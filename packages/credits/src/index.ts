// End credits for Tenvideo: one list of credits, shown as a crawl up the frame, as pages, as a ticker along its
// edge, or (a block of the list) as a poster's billing block; in a studio film's style, an older picture's, a
// typewritten one's, or your own.
//
//   import { cards, crawl, credit, heading, parseCredits, roles, title } from '@tensorworks-net/tenvideo-credits';
//
//   const credits = [title('The Quiet Meridian'), credit('Directed by', 'Mara Ellison'), heading('Cast'), roles([…])];
//   sequence([cards(credits.slice(0, 2)), crawl(credits.slice(2), { end: 'hold' })])
export { billing, credit, heading, legal, logos, names, note, pageBreak, parseCredits, roles, song, space, title, type BillingEntry, type BillingOptions, type Block } from './blocks.ts';
export { creditsStyle, presets as creditsStyles, type CreditsStyle, type Look, type PairLayout, type StyleLike, type StyleName, type StyleOptions } from './style.ts';
export { crawl, type CrawlOptions, type CrawlSource } from './crawl.ts';
export { cards, type CardsOptions, type CardsSource, type PageInfo } from './cards.ts';
export { ticker, type TickerOptions, type TickerSource } from './ticker.ts';
