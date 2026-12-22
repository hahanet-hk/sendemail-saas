import BlockHero from './BlockHero';
import BlockColumns from './BlockColumns';
import BlockRichtext from './BlockRichtext';
import BlockFaq, { faqJsonLd } from './BlockFaq';
import BlockCta from './BlockCta';
import BlockPricing from './BlockPricing';

const MAP = {
  block_hero: BlockHero,
  block_columns: BlockColumns,
  block_richtext: BlockRichtext,
  block_faq: BlockFaq,
  block_cta: BlockCta,
  block_pricing: BlockPricing,
};

export function collectFaqSchemas(blocks) {
  const schemas = [];
  for (const block of blocks || []) {
    if (block.collection === 'block_faq') {
      const ld = faqJsonLd(block.fields);
      if (ld) schemas.push(ld);
    }
  }
  return schemas;
}

export default function renderBlocks(blocks, { currencies, defaultCurrency } = {}) {
  return (blocks || []).map((block, index) => {
    const Cmp = MAP[block.collection];
    if (!Cmp) {
      console.error(`[marketing] unknown block collection: ${block.collection}`);
      return null;
    }
    const extra =
      block.collection === 'block_pricing'
        ? { currencies, defaultCurrency }
        : {};
    return <Cmp key={`${block.collection}-${index}`} fields={block.fields} {...extra} />;
  });
}
