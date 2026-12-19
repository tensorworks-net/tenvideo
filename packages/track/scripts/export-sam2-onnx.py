# Converts a SAM 2.1 checkpoint into the four ONNX files tenvideo-track runs. This is the only step that needs
# Python, and it is done once per model, not per render:
#
#   pip install torch onnx onnxruntime "git+https://github.com/facebookresearch/sam2.git"
#   curl -LO https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_small.pt
#   python export-sam2-onnx.py tiny|small|base_plus|large <checkpoint.pt> <out dir>
#
# (Written against torch 2.5 and sam-2 1.0. Each graph is checked against PyTorch as it is written, and the script
# stops if one differs.)
#
#   encoder.onnx  image (1,3,1024,1024, RGB 0-255)                      -> high0, high1, feat
#   prompt.onnx   feat, high0, high1, coords, labels, multi             -> mask, pointer, score   (the frame that is clicked)
#   track.onnx    feat, high0, high1, memories, their ages, pointers…   -> mask, pointer, score   (every other frame)
#                 (memories and pointers come in a fixed number of slots, with a 0 in *_keep for a slot that is empty:
#                 the same sizes on every frame, which a GPU runs without setting up afresh each time)
#   memory.onnx   feat, mask, score, from_points                        -> memory                 (what a frame leaves behind)
import json, math, os, sys
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from sam2.build_sam import build_sam2_video_predictor
from sam2.modeling.sam2_utils import get_1d_sine_pe

name, checkpoint, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
config = {'tiny': 'sam2.1_hiera_t', 'small': 'sam2.1_hiera_s', 'base_plus': 'sam2.1_hiera_b+', 'large': 'sam2.1_hiera_l'}[name]
os.makedirs(out_dir, exist_ok=True)
torch.manual_seed(0)
model = build_sam2_video_predictor(f'configs/sam2.1/{config}.yaml', checkpoint, device='cpu').eval()
SIZE, DIM, MEM = model.image_size, model.hidden_dim, model.mem_dim
assert SIZE == 1024 and DIM == 256 and MEM == 64 and model.num_maskmem == 7 and model.directly_add_no_mem_embed
assert model.use_obj_ptrs_in_encoder and model.add_tpos_enc_to_obj_ptrs and model.proj_tpos_enc_in_obj_ptrs and model.use_high_res_features_in_sam

class Encoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.m = model
        self.register_buffer('mean', torch.tensor([0.485, 0.456, 0.406]).reshape(1, 3, 1, 1) * 255)
        self.register_buffer('std', torch.tensor([0.229, 0.224, 0.225]).reshape(1, 3, 1, 1) * 255)
    def forward(self, image):
        high0, high1, feat = self.m.forward_image((image - self.mean) / self.std)['backbone_fpn'][-3:]
        return high0, high1, feat

class Prompt(nn.Module):
    def __init__(self):
        super().__init__()
        self.m = model
    def forward(self, feat, high0, high1, coords, labels, multi):
        pix = feat + self.m.no_mem_embed.reshape(1, -1, 1, 1)
        points = {'point_coords': coords, 'point_labels': labels}
        many = self.m._forward_sam_heads(pix, points, None, [high0, high1], True)
        one = self.m._forward_sam_heads(pix, points, None, [high0, high1], False)
        pick = multi.reshape(1, 1) > 0.5
        return torch.where(pick.reshape(1, 1, 1, 1), many[3], one[3]), torch.where(pick, many[5], one[5]), torch.where(pick, many[6], one[6])

class Memory(nn.Module):
    def __init__(self):
        super().__init__()
        self.m = model
    def forward(self, feat, mask, score, from_points):
        high = F.interpolate(mask, size=(SIZE, SIZE), mode='bilinear', align_corners=False)
        seen = torch.where(from_points.reshape(1, 1, 1, 1) > 0.5, (high > 0).float(), torch.sigmoid(high))
        seen = seen * self.m.sigmoid_scale_for_mem_enc + self.m.sigmoid_bias_for_mem_enc
        memory = self.m.memory_encoder(feat, seen, skip_mask_sigmoid=True)['vision_features']
        if self.m.no_obj_embed_spatial is not None:
            memory = memory + (1 - (score > 0).float()).reshape(1, 1, 1, 1) * self.m.no_obj_embed_spatial.reshape(1, -1, 1, 1)
        return memory

def rotate(x, cos, sin):
    """Rotary position encoding in real numbers (the model's own uses complex ones, which ONNX has not)."""
    pairs = x.reshape(*x.shape[:-1], -1, 2)
    a, b = pairs[..., 0], pairs[..., 1]
    return torch.stack([a * cos - b * sin, a * sin + b * cos], dim=-1).flatten(-2)

def attend(q, k, v, skip=None):
    # Every query's score for every key is one large table (4096 by nearly 29,000 for seven memories: half a
    # gigabyte), so it is made in one step and no more: the scale goes on the queries beforehand, and the mark for
    # an empty slot rides along as one more column of the keys (against a column of ones on the queries) instead
    # of being added to the table afterward.
    q = q / math.sqrt(q.shape[-1])
    if skip is not None:
        q, k = torch.cat([q, torch.ones_like(q[..., :1])], dim=-1), torch.cat([k, skip], dim=-1)
    return torch.softmax(q @ k.transpose(-1, -2), dim=-1) @ v

class Track(nn.Module):
    def __init__(self, curr_pos, mem_pos):
        super().__init__()
        self.m = model
        self.register_buffer('curr_pos', curr_pos.flatten(2).permute(0, 2, 1))     # (1, 4096, 256)
        self.register_buffer('mem_pos', mem_pos.flatten(2).permute(0, 2, 1))       # (1, 4096, 64)
        attention = model.memory_attention
        assert attention.pos_enc_at_input and attention.batch_first
        for layer in attention.layers:
            assert not layer.pos_enc_at_attn and layer.pos_enc_at_cross_attn_keys and not layer.pos_enc_at_cross_attn_queries
            assert layer.self_attn.num_heads == 1 and layer.cross_attn_image.num_heads == 1 and layer.cross_attn_image.rope_k_repeat
        turns = attention.layers[0].self_attn.freqs_cis.cpu()
        assert turns.shape == (4096, 128)
        self.register_buffer('cos', turns.real.clone())
        self.register_buffer('sin', turns.imag.clone())

    def remember(self, curr, mem, mem_pos, ptr, ptr_pos, skip):
        attention = self.m.memory_attention
        out = curr + 0.1 * self.curr_pos
        for layer in attention.layers:
            normed = layer.norm1(out)
            own = layer.self_attn
            out = out + own.out_proj(attend(rotate(own.q_proj(normed), self.cos, self.sin), rotate(own.k_proj(normed), self.cos, self.sin), own.v_proj(normed)))
            normed = layer.norm2(out)
            cross = layer.cross_attn_image
            # (every memory is a picture of its own: each is turned by where its tokens are in it; pointers are not)
            keys = rotate(cross.k_proj(mem + mem_pos).reshape(1, -1, 4096, DIM), self.cos, self.sin).reshape(1, -1, DIM)
            keys = torch.cat([keys, cross.k_proj(ptr + ptr_pos)], dim=1)
            out = out + cross.out_proj(attend(rotate(cross.q_proj(normed), self.cos, self.sin), keys, cross.v_proj(torch.cat([mem, ptr], dim=1)), skip))
            normed = layer.norm3(out)
            out = out + layer.linear2(layer.activation(layer.linear1(normed)))
        return attention.norm(out)

    def tokens(self, mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep):
        mem_tokens = mem.flatten(2).permute(0, 2, 1)                                                     # (M, 4096, 64)
        mem_pos = self.mem_pos + self.m.maskmem_tpos_enc[mem_age].reshape(-1, 1, MEM)
        ptr_tokens = ptrs.reshape(-1, DIM // MEM, MEM)                                                   # (P, 4, 64)
        ptr_pos = self.m.obj_ptr_tpos_proj(get_1d_sine_pe(ptr_age, dim=DIM)).unsqueeze(1).expand(-1, DIM // MEM, -1)
        # (an empty slot's tokens are never looked at: their scores are sent so low that softmax gives them nothing)
        skip = torch.cat([(1 - mem_keep).reshape(-1, 1).expand(-1, 4096).reshape(1, -1, 1), (1 - ptr_keep).reshape(-1, 1).expand(-1, DIM // MEM).reshape(1, -1, 1)], dim=1) * -1e4
        return mem_tokens.reshape(1, -1, MEM), mem_pos.reshape(1, -1, MEM), ptr_tokens.reshape(1, -1, MEM), ptr_pos.reshape(1, -1, MEM), skip

    def forward(self, feat, high0, high1, mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep):
        fused = self.remember(feat.flatten(2).permute(0, 2, 1), *self.tokens(mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep))
        outputs = self.m._forward_sam_heads(fused.permute(0, 2, 1).reshape(1, DIM, 64, 64), None, None, [high0, high1], True)
        return outputs[3], outputs[5], outputs[6]

with torch.inference_mode():
    image = torch.rand(1, 3, SIZE, SIZE) * 255
    probe = model.forward_image(torch.zeros(1, 3, SIZE, SIZE))
    curr_pos = probe['vision_pos_enc'][-1]
    encoder, prompt, memory = Encoder().eval(), Prompt().eval(), Memory().eval()
    high0, high1, feat = encoder(image)
    coords, labels = torch.tensor([[[300., 200.], [520., 700.], [400., 400.]]]), torch.tensor([[2, 3, 1]], dtype=torch.int32)
    mask, pointer, score = prompt(feat, high0, high1, coords, labels, torch.tensor([0.]))
    mem_pos = model.memory_encoder(feat, torch.zeros(1, 1, SIZE, SIZE), skip_mask_sigmoid=True)['vision_pos_enc'][-1]
    track = Track(curr_pos, mem_pos).eval()
    left = memory(feat, mask, score, torch.tensor([1.]))
    mem = torch.cat([left, left * 0.9, left * 1.1], dim=0)
    mem_age, ptrs, ptr_age = torch.tensor([6, 0, 1]), torch.cat([pointer, pointer * 0.5], dim=0), torch.tensor([3 / 15, 1 / 15])
    mem_keep, ptr_keep = torch.ones(3), torch.ones(2)

    # the rewritten attention against the model's own
    mine = track.remember(feat.flatten(2).permute(0, 2, 1), *track.tokens(mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep))
    mem_tokens, mem_tpos, ptr_tokens, ptr_tpos, _ = track.tokens(mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep)
    for layer in model.memory_attention.layers:
        layer.self_attn.freqs_cis = layer.self_attn.freqs_cis.cpu(); layer.cross_attn_image.freqs_cis = layer.cross_attn_image.freqs_cis.cpu()
    theirs = model.memory_attention(curr=[feat.flatten(2).permute(2, 0, 1)], curr_pos=[curr_pos.flatten(2).permute(2, 0, 1)],
                                    memory=torch.cat([mem_tokens, ptr_tokens], dim=1).transpose(0, 1), memory_pos=torch.cat([mem_tpos, ptr_tpos], dim=1).transpose(0, 1),
                                    num_obj_ptr_tokens=ptr_tokens.shape[1]).transpose(0, 1)
    print(f'attention rewritten: largest difference {float((mine - theirs).abs().max()):.2e} (values to {float(theirs.abs().max()):.1f})')
    assert float((mine - theirs).abs().max()) < 2e-3
    # …and with empty slots beside the full ones: the answer must not move
    padded = track.remember(feat.flatten(2).permute(0, 2, 1), *track.tokens(
        torch.cat([mem, torch.randn(4, MEM, 64, 64)], dim=0), torch.tensor([6, 0, 1, 0, 0, 0, 0]), torch.tensor([1., 1, 1, 0, 0, 0, 0]),
        torch.cat([ptrs, torch.randn(14, DIM)], dim=0), torch.cat([ptr_age, torch.zeros(14)]), torch.cat([ptr_keep, torch.zeros(14)])))
    print(f'empty slots: largest difference {float((padded - mine).abs().max()):.2e}')
    assert float((padded - mine).abs().max()) < 2e-3

    jobs = [
        ('encoder', encoder, (image,), ['image'], ['high0', 'high1', 'feat'], {}),
        ('prompt', prompt, (feat, high0, high1, coords, labels, torch.tensor([0.])), ['feat', 'high0', 'high1', 'coords', 'labels', 'multi'], ['mask', 'pointer', 'score'], {'coords': {1: 'points'}, 'labels': {1: 'points'}}),
        ('memory', memory, (feat, mask, score, torch.tensor([1.])), ['feat', 'mask', 'score', 'from_points'], ['memory'], {}),
        ('track', track, (feat, high0, high1, mem, mem_age, mem_keep, ptrs, ptr_age, ptr_keep), ['feat', 'high0', 'high1', 'memories', 'memory_ages', 'memory_keep', 'pointers', 'pointer_ages', 'pointer_keep'], ['mask', 'pointer', 'score'],
         {'memories': {0: 'memories'}, 'memory_ages': {0: 'memories'}, 'memory_keep': {0: 'memories'}, 'pointers': {0: 'pointers'}, 'pointer_ages': {0: 'pointers'}, 'pointer_keep': {0: 'pointers'}}),
    ]
    import onnxruntime as ort, warnings
    warnings.filterwarnings('ignore')
    for file, module, inputs, input_names, output_names, axes in jobs:
        path = os.path.join(out_dir, f'{file}.onnx')
        torch.onnx.export(module, inputs, path, input_names=input_names, output_names=output_names, dynamic_axes=axes, opset_version=17, do_constant_folding=True, dynamo=False)
        session = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
        def worst(feed, expected):
            got = session.run(None, {k: v.numpy() for k, v in zip(input_names, feed)})
            largest = max(float(np.abs(g - e.numpy()).max()) for g, e in zip(got, expected))
            assert largest < 5e-3, f'{file}.onnx does not give what PyTorch gives (off by {largest:.2e})'
            return largest
        out = module(*inputs); out = out if isinstance(out, tuple) else (out,)
        note = f'{file}.onnx {os.path.getsize(path) / 2**20:.0f} MB, largest difference from PyTorch {worst(inputs, out):.2e}'
        # the sizes that may change, changed
        if file == 'prompt':
            other = (feat, high0, high1, torch.tensor([[[410., 380.]]]), torch.tensor([[1]], dtype=torch.int32), torch.tensor([1.]))
            note += f'; one click {worst(other, module(*other)):.2e}'
        if file == 'track':
            other = (feat, high0, high1, torch.cat([mem, left * 0.7, left * 1.3, left, left * 0.8], dim=0), torch.tensor([6, 0, 1, 2, 3, 4, 5]), torch.tensor([1., 1, 1, 1, 0, 1, 0]),
                     torch.cat([ptrs, pointer * 2, pointer * 0.1, pointer], dim=0), torch.tensor([.2, .07, .13, .2, .27]), torch.tensor([1., 1, 0, 1, 1]))
            note += f'; 7 slots (5 full) and 5 (4 full) {worst(other, module(*other)):.2e}'
            other = (feat, high0, high1, left, torch.tensor([6]), torch.ones(1), pointer, torch.tensor([1 / 15]), torch.ones(1))
            note += f'; 1 and 1 {worst(other, module(*other)):.2e}'
        print(note, flush=True)
json.dump({'model': f'sam2.1_hiera_{name}', 'imageSize': SIZE, 'memories': model.num_maskmem, 'pointers': model.max_obj_ptrs_in_encoder, 'opset': 17, 'format': 2}, open(os.path.join(out_dir, 'model.json'), 'w'))
print('done')
