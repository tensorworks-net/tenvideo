# Converts a MatAnyone checkpoint (MatAnyone 2, or the first one) into the ONNX file tenvideo-track's `matte`
# option runs. Like export-sam2-onnx.py, this is done once per model and is the only step that needs Python:
#
#   pip install torch onnx onnxruntime hydra-core omegaconf huggingface_hub opencv-python-headless imageio tqdm
#   git clone https://github.com/pq-yang/MatAnyone2
#   curl -LO https://github.com/pq-yang/MatAnyone2/releases/download/v1.0.0/matanyone2.pth
#   PYTHONPATH=MatAnyone2 python export-matanyone-onnx.py matanyone2.pth <out dir>
#
# (MatAnyone's code and weights are under the S-Lab License 1.0, which allows non-commercial use only: read it
# before using the mattes in paid work. Written against torch 2.5 and MatAnyone2 at 0079197.)
#
# MatAnyone follows a target through a clip from a mask of it in one frame, and gives its alpha matte in every frame:
# hair, motion blur and all. Its own code spreads one frame's work over a dozen calls and keeps the memories in
# Python; here one frame is one graph, and the memories go in and come out as tensors:
#
#   matte.onnx   image (1,3,H,W, RGB 0-255; H and W multiples of 16), last (the matte of the frame before), sensory,
#                last_feat, last_value, summaries, memories (keys, shrinkage, values, and a 0 in mem_keep for an empty
#                slot), first, given, deep
#                -> alpha, and what this frame leaves behind: sensory, feat, value, summary, key, shrink
#
#   given = 1    `last` is the mask the target is pointed out with: nothing is predicted, the frame is only remembered
#   first = 1    the frame is the one just pointed out: it is answered from that one memory alone
#   deep = 1     the frame is going to be kept as a memory (every fifth is)
#
# The loop round it is run() below, which tenvideo-track repeats in TypeScript (src/matte.ts). It is proved here
# against MatAnyone's own InferenceCore before anything is written, and the graph against PyTorch after.
import json, math, os, sys, warnings
os.environ.setdefault('CUDA_VISIBLE_DEVICES', '')     # the conversion runs on the processor, in full precision
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F

checkpoint, out_dir = sys.argv[1], sys.argv[2]
try:
    import matanyone2 as package
    from matanyone2.utils.get_default_model import get_matanyone2_model as build
    from matanyone2.inference.inference_core import InferenceCore
    from matanyone2.model import modules
    from matanyone2.model.transformer import positional_encoding, object_transformer, object_summarizer
except ImportError:
    import matanyone as package
    from matanyone.utils.get_default_model import get_matanyone_model as build
    from matanyone.inference.inference_core import InferenceCore
    from matanyone.model import modules
    from matanyone.model.transformer import positional_encoding, object_transformer, object_summarizer

warnings.filterwarnings('ignore')
os.makedirs(out_dir, exist_ok=True)
torch.manual_seed(0)
model = build(checkpoint, torch.device('cpu')).eval()
cfg = model.cfg
KEY, VALUE, QUERIES, EMBED, TOP, EVERY, MOST, WARMUP = cfg.model.key_dim, cfg.model.value_dim, cfg.model.object_transformer.num_queries, cfg.model.embed_dim, cfg.top_k, cfg.mem_every, cfg.max_mem_frames, 10
assert model.single_object and not cfg.use_long_term and not cfg.flip_aug and cfg.stagger_updates >= cfg.mem_every and cfg.chunk_size < 1
assert cfg.model.pixel_dim == VALUE == cfg.model.sensory_dim == EMBED == 256

def synthetic(count, height, width):
    """A clip to test with: a bright blob drifting over a textured ground (frames 0-255, and the blob's mask)."""
    ys, xs = torch.meshgrid(torch.arange(height).float(), torch.arange(width).float(), indexing='ij')
    ground = F.interpolate(torch.rand(1, 3, height // 8, width // 8), size=(height, width), mode='bicubic').clamp(0, 1)[0]
    frames, masks = [], []
    for t in range(count):
        cx, cy = width * (0.35 + 0.012 * t), height * (0.5 + 0.1 * math.sin(t / 3))
        blob = torch.sigmoid((min(height, width) * 0.22 - torch.hypot(xs - cx, ys - cy)) / 1.5)
        frames.append(((ground * (1 - blob) + torch.tensor([0.9, 0.6, 0.2]).reshape(3, 1, 1) * blob) * 255).round())
        masks.append(blob)
    return frames, masks

def theirs(frames, seed):
    """MatAnyone's own loop (inference_matanyone2.py), in full precision."""
    core, out = InferenceCore(model, cfg=cfg), []
    core.step(frames[0] / 255, seed * 255, objects=[1])
    for _ in range(WARMUP + 1):
        prob = core.step(frames[0] / 255, first_frame_pred=True)
    out.append(core.output_prob_to_mask(prob))
    for image in frames[1:]:
        out.append(core.output_prob_to_mask(core.step(image / 255)))
    return out

with torch.inference_mode():
    frames, masks = synthetic(28, 96, 160)
    expected = theirs(frames, (masks[0] > 0.5).float())

# From here on the parts of MatAnyone that ONNX cannot say for a picture of any size are said another way. Each is
# the same arithmetic, and the comparison below is of the model so changed against the model as it came.
def shrink(g, ratio=1 / 2, mode='area', align_corners=None):
    """'area' scaling down by a whole number is the average over that many pixels"""
    small = F.avg_pool2d(g.flatten(0, 1), round(1 / ratio))
    return small.view(g.shape[0], g.shape[1], *small.shape[1:])
modules.downsample_groups = shrink

def positions(self, tensor):
    """PositionalEncoding.forward without the cache and without writing into slices"""
    five = len(tensor.shape) == 5
    if five: tensor = tensor[:, 0]
    h, w = (tensor.shape[1], tensor.shape[2]) if self.channel_last else (tensor.shape[2], tensor.shape[3])
    ys, xs = torch.arange(h, dtype=torch.float32), torch.arange(w, dtype=torch.float32)
    if self.normalize:
        ys, xs = ys / (ys[-1] + self.eps) * self.scale, xs / (xs[-1] + self.eps) * self.scale
    ey, ex = positional_encoding.get_emb(ys[:, None] * self.inv_freq[None]), positional_encoding.get_emb(xs[:, None] * self.inv_freq[None])
    emb = torch.cat([ex[None].expand(h, -1, -1), ey[:, None].expand(-1, w, -1)], dim=-1)
    if (not self.channel_last and self.transpose_output): pass
    elif (not self.channel_last) or self.transpose_output: emb = emb.permute(2, 0, 1)
    return emb[None, None] if five else emb[None]
positional_encoding.PositionalEncoding.forward = positions

def blocked(self, logits, selector=None, seg_pass=False):
    """QueryTransformer._get_aux_mask for one target: half the queries may not look at the target, half may look
    at nothing else, and a query left with nowhere to look may look everywhere."""
    target = (logits >= 0).flatten(2).float()                                                              # (1, 1, hw)
    mask = torch.cat([(1 - target).expand(-1, self.num_queries // 2, -1), target.expand(-1, self.num_queries // 2, -1)], dim=1)
    mask = mask * (1 - mask.min(dim=-1, keepdim=True)[0])
    return (mask > 0.5).unsqueeze(1).expand(-1, self.num_heads, -1, -1).flatten(0, 1)
original = object_transformer.QueryTransformer._get_aux_mask
for _ in range(4):
    sample = torch.randn(1, 1, 6, 10) + torch.randn(1)
    assert torch.equal(blocked(model.object_transformer, sample), original(model.object_transformer, sample, None))
assert torch.equal(blocked(model.object_transformer, torch.ones(1, 1, 6, 10)), original(model.object_transformer, torch.ones(1, 1, 6, 10), None))
object_transformer.QueryTransformer._get_aux_mask = blocked

def summarize(self, masks, value, need_weights=False):
    """ObjectSummarizer.forward: the same sums, as a matrix product"""
    masks = F.avg_pool2d(masks, 16).unsqueeze(-1)
    half = self.num_summaries // 2
    allowed = torch.cat([masks.expand(-1, -1, -1, -1, half), (1 - masks).expand(-1, -1, -1, -1, half)], dim=-1)
    value = self.input_proj(value.permute(0, 1, 3, 4, 2))
    value = value + self.pos_enc(value)
    weights = (self.weights_pred(value).sigmoid() * allowed).flatten(2, 3)                                # (1, 1, hw, Q)
    sums = weights.transpose(-1, -2) @ self.feature_pred(value).flatten(2, 3)                             # (1, 1, Q, C)
    return torch.cat([sums, weights.sum(2).unsqueeze(-1)], dim=-1), None
object_summarizer.ObjectSummarizer.forward = summarize

class Step(nn.Module):
    def __init__(self):
        super().__init__()
        self.m = model
        self.register_buffer('mean', torch.tensor(list(cfg.model.pixel_mean)).reshape(1, 3, 1, 1))
        self.register_buffer('std', torch.tensor(list(cfg.model.pixel_std)).reshape(1, 3, 1, 1))

    def forward(self, image, last, sensory, last_feat, last_value, summaries, mem_keys, mem_shrink, mem_values, mem_keep, first, given, deep):
        m = self.m
        first, given, deep = first.reshape(1, 1, 1, 1), given.reshape(1, 1, 1, 1) > 0.5, deep.reshape(1, 1, 1, 1) > 0.5
        x = (image / 255 - self.mean) / self.std
        scales = m.pixel_encoder(x)                                   # at 1/16, 1/8, 1/4, 1/2, and the picture itself
        feat = m.pix_feat_proj(scales[0])
        key, shrinkage, selection = m.key_proj(scales[0], need_s=True, need_e=True)
        last16 = F.avg_pool2d(last, 16)

        # What the memories hold for each place in this frame: its thirty nearest places in them, by key, weighed.
        # Every place's score against every remembered place is one large table (3,600 by 18,000 for a 1280 x 720
        # picture and five memories), so it is made in a single product: the shrinkage, the constant term and the
        # mark for an empty slot ride along as columns of the keys.
        mk, ms = mem_keys.flatten(2).transpose(1, 2).reshape(-1, KEY), mem_shrink.flatten(2).transpose(1, 2).reshape(-1, 1)
        skip = ((1 - mem_keep).reshape(-1, 1, 1) * torch.ones_like(mem_shrink.flatten(2).transpose(1, 2))).reshape(-1, 1) * -1e4
        qk, qe = key.flatten(2)[0], selection.flatten(2)[0]                                                  # (64, hw)
        keys = torch.cat([mk * mk * ms, mk * ms, ms, skip], dim=1)                                           # (N, 130)
        queries = torch.cat([-qe, 2 * qk * qe, -(qe * qk * qk).sum(0, keepdim=True)], dim=0) / math.sqrt(KEY)
        best, which = torch.topk(keys @ torch.cat([queries, torch.ones_like(qk[:1])], dim=0), k=TOP, dim=0)  # (30, hw)
        nearest = mem_values.flatten(2).transpose(1, 2).reshape(-1, VALUE)[which]                            # (30, hw, 256)
        read = (nearest * torch.softmax(best, dim=0).unsqueeze(-1)).sum(0).transpose(0, 1).unsqueeze(0).reshape(feat.shape)

        # …trusted where the picture has changed since the last frame, and the last frame's own value kept where
        # it has not (which is what holds a matte steady)
        u = m.temp_sparity
        change = u.conv3x3_out(u.relu(u.bn2(u.conv3x3(u.relu(u.bn1(u.conv1x1_v2(torch.cat([last_feat, feat, last16, read - last_value], dim=1))))))))
        trust = torch.sigmoid(change) * (1 - first)
        read = read * trust + last_value * (1 - trust)

        fused = m.pixel_fuser(feat, read.unsqueeze(1), sensory.unsqueeze(1), last16, None)
        readout, _ = m.object_transformer(fused, summaries.reshape(1, 1, 1, QUERIES, EMBED + 1))
        moved, logits = m.mask_decoder(scales, readout, sensory.unsqueeze(1), update_sensory=True)
        alpha = torch.where(given, last, logits.clamp(0, 1))

        # what the frame leaves: its value for the memory, a summary of the target, and the short-term state
        mid = torch.where(given, sensory, moved[:, 0])
        value, deeper = m.mask_encoder(x, feat, mid.unsqueeze(1), alpha, None, deep_update=True)
        summary, _ = m.object_summarizer(alpha, value)
        return alpha, torch.where(deep, deeper[:, 0], mid), feat, value[:, 0], summary[0], key, shrinkage

def run(step, frames, seed):
    """The loop: what tenvideo-track does with matte.onnx (src/matte.ts is this, in TypeScript)."""
    h, w = frames[0].shape[-2] // 16, frames[0].shape[-1] // 16
    zeros = lambda channels: torch.zeros(1, channels, h, w)
    state = {'last': seed.reshape(1, 1, *seed.shape[-2:]), 'sensory': zeros(VALUE), 'feat': zeros(VALUE), 'value': zeros(VALUE), 'summaries': torch.zeros(1, QUERIES, EMBED + 1)}
    first, recent = None, []
    def call(image, flags):
        slots = ([first] if first else []) + recent
        empty = MOST - len(slots)
        keys, shrinks, values = (torch.cat([slot[i] for slot in slots] + [zeros(c)] * empty) for i, c in ((0, KEY), (1, 1), (2, VALUE)))
        keep = torch.tensor([1.] * len(slots) + [0.] * empty)
        alpha, sensory, feat, value, summary, key, shrinkage = step(image.reshape(1, 3, *image.shape[-2:]), state['last'], state['sensory'], state['feat'], state['value'], state['summaries'],
                                                                    keys, shrinks, values, keep, *(torch.tensor([float(flag)]) for flag in flags))
        state.update(last=alpha, sensory=sensory, feat=feat, value=value)
        return alpha, (key, shrinkage, value), summary
    # the frame the target is pointed out in: remembered as given, then answered and remembered again a few times
    # over, each answer from the one before, until the matte has settled
    _, first, state['summaries'] = call(frames[0], (1, 1, 1))
    for _ in range(WARMUP + 1):
        alpha, first, state['summaries'] = call(frames[0], (1, 0, 1))
    out, since = [alpha[0, 0]], 0
    for image in frames[1:]:
        since += 1
        alpha, memory, summary = call(image, (0, 0, since >= EVERY))
        if since >= EVERY:      # every fifth frame is kept: the first for good, the four most recent beside it
            recent, since = (recent + [memory])[-(MOST - 1):], 0
            state['summaries'] = state['summaries'] + summary
        out.append(alpha[0, 0])
    return out

names_in = ['image', 'last', 'sensory', 'last_feat', 'last_value', 'summaries', 'mem_keys', 'mem_shrink', 'mem_values', 'mem_keep', 'first', 'given', 'deep']
names_out = ['alpha', 'sensory_out', 'feat', 'value', 'summary', 'key', 'shrink']
with torch.inference_mode():
    step = Step().eval()
    mine = run(step, frames, (masks[0] > 0.5).float())
    off = [float((a - b).abs().max()) for a, b in zip(mine, expected)]
    print(f'the loop against MatAnyone\'s own, {len(frames)} frames: largest difference {max(off):.2e} (mean {float(torch.stack([(a - b).abs().mean() for a, b in zip(mine, expected)]).mean()):.2e})', flush=True)
    assert max(off) < 2e-2, 'the loop here does not give what MatAnyone\'s own gives'

    def feed(height, width, slots, full, flags):
        h, w = height // 16, width // 16
        image, mask = synthetic(1, height, width)
        return (image[0][None], (mask[0] > 0.5).float()[None, None], torch.randn(1, VALUE, h, w) * 0.3, torch.randn(1, VALUE, h, w), torch.randn(1, VALUE, h, w), torch.randn(1, QUERIES, EMBED + 1).abs(),
                torch.randn(slots, KEY, h, w), torch.rand(slots, 1, h, w) + 1, torch.randn(slots, VALUE, h, w), torch.tensor([1.] * full + [0.] * (slots - full)), *(torch.tensor([float(flag)]) for flag in flags))
    example = feed(96, 160, MOST, 3, (0, 0, 1))
    # an empty slot must not move the answer
    alone = step(*example[:6], *(t[:3] for t in example[6:10]), *example[10:])
    padded = max(float((a - b).abs().max()) for a, b in zip(step(*example), alone))
    print(f'empty slots: largest difference {padded:.2e}')
    assert padded < 1e-3

    path = os.path.join(out_dir, 'matte.onnx')
    size, grid = {2: 'height', 3: 'width'}, {2: 'rows', 3: 'columns'}
    torch.onnx.export(step, example, path, input_names=names_in, output_names=names_out, opset_version=17, do_constant_folding=True, dynamo=False, dynamic_axes={
        'image': size, 'last': size, 'alpha': size, 'sensory': grid, 'last_feat': grid, 'last_value': grid, 'sensory_out': grid, 'feat': grid, 'value': grid, 'key': grid, 'shrink': grid,
        'mem_keys': {0: 'memories', **grid}, 'mem_shrink': {0: 'memories', **grid}, 'mem_values': {0: 'memories', **grid}, 'mem_keep': {0: 'memories'}})
    import onnxruntime as ort
    session = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
    note = f'matte.onnx {os.path.getsize(path) / 2**20:.0f} MB, largest difference from PyTorch'
    for label, case in (('', example), ('; pointed out', feed(96, 160, MOST, 0, (1, 1, 1))), ('; first', feed(96, 160, MOST, 1, (1, 0, 1))), ('; upright 160 x 96', feed(160, 96, MOST, 5, (0, 0, 0))), ('; 128 x 192, 2 slots', feed(128, 192, 2, 2, (0, 0, 1)))):
        got = session.run(None, {name: value.numpy() for name, value in zip(names_in, case)})
        largest = max(float(np.abs(g - e.numpy()).max()) for g, e in zip(got, step(*case)))
        assert largest < 5e-3, f'matte.onnx does not give what PyTorch gives{label} (off by {largest:.2e})'
        note += f'{label} {largest:.2e}'
    print(note, flush=True)
json.dump({'model': package.__name__, 'kind': 'matte', 'multiple': 16, 'memories': MOST, 'every': EVERY, 'warmup': WARMUP, 'key': KEY, 'value': VALUE, 'summaries': [QUERIES, EMBED + 1], 'opset': 17, 'format': 1}, open(os.path.join(out_dir, 'model.json'), 'w'))
print('done')
