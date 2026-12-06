import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// Content collection for all guide/article pages.
// Files live in src/content/guides/<lang>/<slug>.md
const guides = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/guides' }),
  schema: z.object({
    title: z.string(),
    // Top-level hub the page belongs to
    category: z.enum(['immigration', 'work', 'tax', 'students', 'live', 'about']),
    // Optional pillar/overview page this page sits under (its slug, without the
    // `en/` prefix). Pages with a parent are hidden from the homepage hub list
    // and instead surface under the pillar page's "In this section" block.
    parent: z.string().optional(),
    lang: z.string().default('en'),
    // Answer-first summary used for meta description + AI extraction
    summary: z.string(),
    // Optional search snippet overrides. seoTitle is the full <title> (no
    // " — Relocation.ge" suffix added; keep it under ~60 characters).
    // seoDescription replaces summary in <meta name="description"> (~120–155
    // characters). The H1 and on-page summary stay as they are.
    seoTitle: z.string().max(70).optional(),
    seoDescription: z.string().max(170).optional(),
    // "Last reviewed" — changes ONLY on a real content review (trust signal)
    reviewed: z.coerce.date(),
    // "Last checked" — bumped automatically every day by GitHub Actions
    checked: z.coerce.date(),
    // Primary sources, rendered as citations
    sources: z
      .array(z.object({ name: z.string(), url: z.string().url() }))
      .default([]),
    // Optional FAQ block -> rendered + emitted as FAQPage schema.org
    faq: z
      .array(z.object({ q: z.string(), a: z.string() }))
      .default([]),
    // Optional "Important" notice banner shown at the top of the page. May
    // contain inline HTML (e.g. a link); it is authored content, rendered as-is.
    notice: z.string().optional(),
    // Ordering within a hub
    order: z.number().default(99),
    // Hide from navigation if needed
    draft: z.boolean().default(false),
  }),
});

export const collections = { guides };
