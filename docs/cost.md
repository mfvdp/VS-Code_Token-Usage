<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# The “API cost” column

Part of the [Token Pace documentation](../README.md#documentation).

What this usage would have cost through the provider API at list prices, computed per model,
because the rates differ by a factor of 50.

**On a subscription you do not pay these amounts.** The figure has no billing relationship;
it only answers “what would this have been through the API”. Every such number carries a `~`.

**Prices as of 22 December 2026**: that day the whole table was held against the three providers' pages, and every row
still on them read as it had. The pages are Anthropic's (platform.claude.com; most rows were first read from the model
table on [docs.claude.com](https://docs.claude.com)), OpenAI's
([developers.openai.com/api/docs/pricing](https://developers.openai.com/api/docs/pricing)) and Google's
([aistudio.google.com](https://aistudio.google.com/docs/pricing), where the old address,
[ai.google.dev](https://ai.google.dev/gemini-api/docs/pricing), leads now). A row that has left its page keeps the
figures last read there: Claude 3.x, GPT-5, GPT-5 mini, nano and pro, Gemini 4 Argon, 3.7 Flash, 3.5 Flash and
2.5 Flash. Gemini 2.5 Pro has left it too; its rates since 1 December come from Google's deprecations page.

Every rule carries the day it was first read and names the page it was read from — `docs.claude.com`,
`platform.claude.com`, `developers.openai.com`, `ai.google.dev` or `aistudio.google.com`, the host names an export
lists as its `sources`. Most Anthropic and OpenAI rows begin on 6 September 2026; the legacy Anthropic rows (Claude
4.x and 3.x) come from an earlier check of the same table on 13 August 2026, and the **Claude Opus 5.5** row from a
check of Anthropic's pricing page on **24 September 2026**
([platform.claude.com](https://platform.claude.com/docs/en/about-claude/pricing)). The **Gemini** rows (2.0) come from
a check of Google's Gemini Developer API pricing page on **1 October 2026**. The **OpenAI** page and its
prompt-caching guide, and Google's page for its Gemini 4 rows, were read again on **4 December 2026** (2.1.3): a row
whose figures changed that day has a rule from it, and the rule before it ends that day, so a day before the check
keeps the figures the table held for it. A later check that finds a rate unchanged moves no first day.

So a rate never applies retroactively without saying so: a bucket from a day no rule covers is priced from the nearest
known rule, and the exports mark such a figure (`priceApproximate`). The dashboard marks no single figure — that mark would
stand on most of the history before a row's first check — but names the day the prices were checked, in the Models table's
`list as of` and in the footnote: `Prices as of 2026-12-22.` A row read after the table's day is named beside it with a day
of its own (*checked later: …*, more than three rows of one provider and day as one item with their count; the export's
`pricing.checked_later` lists each by its model), and its `list as of` date is its own; today there is none.
A footnote after it names the pages those prices were read from, by host name and as text, never as a link — *Price
sources: docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev, aistudio.google.com.*, under a
provider view that provider's own. A status-bar tooltip that prints an *API cost* column says the same under its
tables, whether or not `tokenPace.tooltipExplanations` is on: the days, *your configured rates* while they apply, and
the pages of the tooltip's own providers — a Codex quota tooltip names no Claude row.

**Claude Opus 5.5** (1.8): $4 per million input tokens, $5 for a 5-minute cache write, $8 for a
1-hour cache write, $0.20 for a cache hit and $20 for output; fast mode $8 in and $40 out. Until 1.8
the table had no row for it, so its usage was reported as unpriced — left out of the total, the model
named. Since 1.8 it is priced everywhere the page shows a cost, and its usage from the days before
24 September 2026 is priced from this row, and the exports mark it (`priceApproximate`).

**Claude Opus 5.6 and Sonnet 5.6**, read on 22 December 2026, the day after their release: Opus 5.6 costs what Opus 5.5
does — $4, $5 for a 5-minute write, $8 for a 1-hour write, $0.20 for a cache hit, $20 for output, fast mode $8 in and $40
out — and Sonnet 5.6 what Sonnet 5.5 does, $2, $2.50, $4, $0.10 and $10. Both are Claude Code's defaults since 2.1.354.
Under the family fallback (*Unknown models*, below) an Opus or Sonnet model the table does not know borrows their rates,
the newest priced ones.

**Claude Fable 5.2, Mythos 5.2 and Sonnet 5.5** (2.1.3), read from Anthropic's pricing page on 4 December 2026:
Fable 5.2 and Mythos 5.2 cost $8 per million input tokens, $10 for a 5-minute cache write, $16 for a 1-hour cache
write, $0.20 for a cache hit and $40 for output, fast mode $16 in and $80 out; Sonnet 5.5 costs $2, $2.50, $4, $0.10
and $10. Until 2.1.3 they had no row, so their usage was reported as unpriced; a day before the check is priced from
these rows and marked in the exports (`priceApproximate`). Under the family fallback a Fable or Mythos model
the table does not know borrows these rates.

**Claude Haiku 5.5** is priced by the length of each request's prompt, the whole request at one of two rates. Per million
tokens, read on 4 December 2026 and the same on 22 December 2026:

| Prompt | Input | 5-minute write | 1-hour write | Cache hit | Output |
| --- | --- | --- | --- | --- | --- |
| up to 100,000 tokens | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 |
| over 100,000 tokens | $0.50 | $0.625 | $1 | $0.05 | $2.50 |

The length counts all input tokens, the cache reads and the cache writes included, and US-only inference costs 1.1× at
both rates. Token Pace files each Claude Code reply of the model by its own prompt, as [`short` or
`long`](counting.md), so the two prices never mix. Usage counted by 2.1.3 or earlier was stored without that length,
short and long prompts together, and stays **unpriced** (*no price on file*): it is not guessed. The command
*Token Pace: Re-read Token History* reads the transcripts still on disk again (Claude Code keeps them for about 30 days)
and prices what it finds; older usage of the model stays out of the total, which says it is a lower bound. Three more consequences:

* Under `tokenPace.unknownModelPricing: family` its usage no longer borrows Claude Haiku 4.5's $1 / $5, and no other Haiku
  borrows its rates: a Haiku the table does not know still borrows Haiku 4.5's.
* A `tokenPace.customPrices` entry replaces the rates of a short prompt; the long ones stay the list's, as for Gemini. One
  that states `input` and `output` also prices the usage stored without a length, as it did before.
* The [seven-day block](agents.md#last-7-days) of the Agents section names no cost for an agent on this model: an agent's
  entry sums its replies and keeps no single prompt's length.

* **Anthropic cache rates** are fixed multiples of the input rate — 5-minute write 1.25×,
  1-hour write 2×, read 0.1× — and the two write TTLs are counted separately. The read multiple
  is overridden where it is not universal: Fable 5.1 and Mythos 5.1 read cache at a flat
  $0.25/MTok (0.025×), and deriving it from the multiple would overstate cache-heavy usage
  fourfold; Opus 5.5 reads it at $0.20/MTok (0.05×), and so do Opus 5.6 and, at $0.10, Sonnet 5.5 and 5.6.
* **OpenAI**: the cached-read rate is stated separately, and `input_tokens` already includes the cached tokens —
  counting both would pay for them twice. Since 2.1.3 it includes the cache writes too, as OpenAI's prompt-caching
  guide says (*input tokens use the uncached-input, cached-input, or cache-write rate*) and Codex copies them into its
  rollout (`cache_write_input_tokens`): a written token is counted once, as a write, and fresh input is the input less
  the cache reads and the writes. **GPT-5.6 and later** bill a write at the page's *30m write* rate, 1.25× input;
  the rollout does not say a write's lifetime, so a write with the 12-hour lifetime (2.5×) is priced at the 30-minute
  rate too, and such a cost is a lower bound. The models before GPT-5.6 have *no additional cache-write charge*: a
  write of theirs costs the input rate. Every Codex write is shown under *Write 5m* (the export's `cacheWrite5m`).
  Until 2.1.2 a write was counted twice in the usage — once in the input, once as a write — and priced at the input
  rate: a response of 100,000 input tokens, 40,000 of them read from the cache and 60,000 written, and 10,000 output
  tokens showed a usage of 130,000 instead of 70,000 and, on GPT-5.6 Terra, $0.248 instead of $0.278. The write rates
  were read on 4 December 2026; a day before it keeps the figures the table held then, a write at the input rate.
* **OpenAI, read again (2.1.3)**: GPT-5.6 Sol costs $5 per million input tokens, $0.50 cached and $30 output (until
  then the table held $4 / $0.40 / $20, which still prices the days before the check). New rows, Standard rates of a
  prompt up to 272K tokens: GPT-6.2 Astra $8 / $0.40 / $40, GPT-6.2 Sol and GPT-6.1 Sol $2 / $0.10 / $10, GPT-6.1 Terra
  $1 / $0.05 / $5, GPT-6 Sol $2 / $0.20 / $10, GPT-6 Luna $0.10 / $0.01 / $0.50 and GPT-6 Cyber $20 / $2 / $100, each
  with its 30-minute write at 1.25× input. OpenAI prices a request above 272K input tokens at its long-context rates
  (GPT-6 Astra $20 / $2 / $75); a Codex rollout does not give the prompt size the reader would file such a turn by, so
  it is priced at the short-context rate — a lower bound. A GPT-6.x name the page does not list stays unpriced; no
  family fallback is added for GPT-6.
* **GPT-6.3 Astra and GPT-6.2 Cyber**, read on 22 December 2026: $8 / $0.40 / $40 for GPT-6.3 Astra, Codex's default model
  since 0.178, and $40 / $2 / $200 for GPT-6.2 Cyber (Trusted Access), each with its 30-minute write at 1.25× input.
* **Google (Gemini CLI, 2.0)**: as for OpenAI, the cached-input rate (the page's *Context caching price*) is stated
  separately, no cache write is charged per token, and a response's prompt count already includes its cached tokens.
  Output is priced *including thinking tokens*, as the page says. The rows are the page's *Standard* paid rates per
  1M tokens — Batch, Flex and Priority are not modelled (Gemini CLI sends standard requests), nor an explicit cache's
  storage per hour. A recording does not say which tokens were audio, so every token is priced at the text / image /
  video rate; where Google prices audio input apart (Gemini 2.5 Flash, 2.5 Flash-Lite, 3.1 Flash-Lite, 3 Flash
  Preview), audio is priced too low.
* **Long context** (Gemini): Google prices a request whose prompt is longer than **200,000 tokens** at a higher rate,
  the whole request — **Gemini 2.5 Pro**, until 1 December 2026 (below), $1.25 / $0.125 cached / $10 below it and $2.50 / $0.25 / $15 above it,
  **Gemini 3.1 Pro Preview** $2 / $0.20 / $12 and $4 / $0.40 / $18. Token Pace files such a response under the tier
  `long` — a bucket of its own, so the two prices never mix — and prices it at the long-context rates. The Models table
  shows its row with `long` beside the model and the long-context rates in its *Price* column. A `long` bucket of a
  model whose long-context rate is not on file is reported as **unpriced** with the reason *long-context rate unknown*
  and left out of the total; a tooltip with a cost says *N long-context tokens have no published long-context rate and
  are left out.* The tier is chosen when the response is read, from the model's row of that day: a model the table
  prices the same at every length, or does not know, is never `long`.
* **The promotional rate** (Gemini): **Gemini 3.8 Flash**, **3.7 Flash** and **3.6 Flash** cost $0.75 per million input
  tokens, $0.075 cached and $3.75 output through 31 December 2026, and $1.50 / $0.15 / $7.50 from 1 January 2027 —
  two rules each, the first ending the day the second begins; a day's usage is priced by the rule of its day, a month
  rolled up (*YYYY-MM*) by the rule of its first day. The other Gemini rows: 3.5 Flash $1.50 / $0.15 / $9, 3.5
  Flash-Lite $0.30 / $0.03 / $2.50, 3.1 Flash-Lite $0.25 / $0.025 / $1.50, 3 Flash Preview $0.50 / $0.05 / $3, 2.5 Flash
  $0.30 / $0.03 / $2.50 and 2.5 Flash-Lite $0.10 / $0.01 / $0.40.
* **Gemini 4, read again (2.1.3)**: Google's page of 4 December 2026 lists **Gemini 4 Carbon** at $4 per million
  input tokens, $0.20 cached and $20 output, **Gemini 4 Neon** at $3 / $0.15 / $15 and **Gemini 4 Hydrogen** at $1.50 /
  $0.075 / $7.50, with no long-context rate. **Gemini 4 Argon** is deprecated: $4 / $0.20 / $20 until 15 December 2026,
  when its requests route to Gemini 4 Carbon at Carbon's rates — two rules, the first ending the day the second begins,
  the same figures. A day before the check has no rule of these rows, so it is priced from the check and marked
  approximate in the exports. Gemini 4 Live and Live Translate (audio models Gemini CLI does not send) have no row.
* **Gemini 2.5 Pro and 2.5 Flash are answered by other models**: since 1 December 2026 Google routes `gemini-2.5-pro` to
  Gemini 3.8 Flash and bills it at that model's rates — $0.75 / $0.075 / $3.75, from 1 January 2027 $1.50 / $0.15 / $7.50,
  at every prompt length. `gemini-2.5-pro` is still Gemini CLI's default model. Until this version the table charged 2.5
  Pro's own rates after that day; its usage since 1 December is priced anew, what was filed under `long` included. A prompt above
  200,000 tokens still gets its `long` row, at the same rates. 2.5
  Flash is billed at 3.5 Flash-Lite's rates, the figures it already had. 3.7 Flash and 3.5 Flash are routed too, to 3.8
  Flash and 3.6 Flash; Google names no rate for that, so both keep their own.
* **Gemini Helium**, read on 22 December 2026: $1.50 / $0.075 / $7.50, with no long-context rate.
* **Gemini cache writes from 12 January 2027**: Google has announced that a cache write on a Gemini 4 model then costs
  1.25× the input rate. Gemini CLI's recordings hold no count of written tokens, so such a cost will be a lower bound.
* **Not on Google's page**: `gemini-3-pro-preview` (Gemini CLI's preview default) and `gemini-3-flash` (its legacy
  Flash) have no row, and nor has an alias such as `auto` or `flash`; their tokens are reported as unpriced (`–`).
* **On a Google login** — the free tier, Google AI Pro or Ultra — Gemini CLI's requests are not billed per token: the
  figure is the API list price of the same tokens, as it is for a Claude or ChatGPT subscription.
* **Fast mode** is priced only where the table actually publishes fast rates. Today that is
  Claude **Opus 5.6** and **Opus 5.5** ($8 / $40), **Opus 5** ($10 / $50), **Fable 5.2** and **Mythos 5.2** ($16 / $80), and
  **Opus 4.8** ($10 / $50) for the turns before its fast mode ended on 30 November 2026 — twice their standard rates; their cache rates are scaled by the same factor, which is stated rather than applied
  silently — and GPT-6 Astra; Opus 4.6 accepts fast requests but runs and bills them at its
  standard rates. Fast-mode usage of any other model is reported as **unpriced** with the reason
  *fast rate unknown* and left out of the total — the tokens are known, only their price is not.
  Billing it at the standard rate would understate fast turns by a factor of two or more.
* **US-only inference** (`usage.inference_geo === "us"`) carries a **1.1×** surcharge, applied to
  the token cost of those buckets.
* **After a downgrade to 2.1.3** the filed Claude Haiku 5.5 usage is kept and counted, and unpriced, as the whole model is
  there ([Counting](counting.md)).
* **A tier this version does not know** — one a later version recorded before a downgrade, or an edited state file —
  is never priced at the standard rates (2.1.3): its tokens are kept and counted, and reported as **unpriced** (*no
  price on file*), so the total says it is a lower bound.
* **Web search** is billed per call, not per token: **$10 per 1,000 searches** (Anthropic). Web
  fetch is free. Codex reports no such counter and contributes nothing there.

**Your own rates.** `tokenPace.pricing.multiplier` scales every list price for a contract
discount (`0.9` for 10 % off). `tokenPace.customPrices` merges **field-wise** over the built-in
table, so you can correct a single rate and leave the rest alone; keys are normalised, so
`claude-opus-5[1m]` and `Anthropic/GPT-5` both find their model. Non-numeric or negative values
are ignored, not guessed. As soon as either applies, the figures are labelled “at your
configured rates”, the dashboard's *API cost* columns are headed *API cost (your rates)*, the key figures'
*API equivalent* card explains itself as *what the same tokens would have cost through the API at your
configured rates*, every status-bar tooltip with a cost — the budget entry's included — says *your
configured rates* in its price line, and `tokenPace.pricing.showListPrice` adds the undiscounted figure as a second
column, in the manner of the `amount` / `list_amount` pair of the provider analytics APIs. The CSV
and JSON [exports](export.md) carry both amounts for every bucket, whatever `showListPrice` says —
`costUsd` at your configured rates and `listCostUsd` at the list price — with the day of the rule
each was priced by (`priceFrom`) and whether no rule covered its day (`priceApproximate`). Where a
custom price alone prices a model the table does not know, the two amounts are the same: a discount
against a price that was never published would be an invention.

**Unknown models.** `tokenPace.unknownModelPricing: strict` (default) reports a lower bound and
names the models rather than inventing a number. `family` opts in to borrowing the newest priced
model of the same family (`claude-opus-4-9` → `claude-opus-5-6`, `gpt-5.7-mini` → `gpt-5.4-mini`),
and every figure so derived is marked as a family fallback in the tooltip, the dashboard
footnotes, the markdown summary and the export. Gemini has no family of its own (2.0): a preview or
otherwise unknown Gemini model is never priced as another — `gemini-3-pro-preview` stays unpriced under
either value —, and `family` prices a Gemini name only where it is a priced name with a trailing version
number (`gemini-2.5-pro-002` → `gemini-2.5-pro`).

`tokenPace.showCost: false` hides the column everywhere.

Amounts are shown to the cent below $100 and rounded to whole dollars from $100 up, where
the cents no longer carry information anyone acts on. Exactly zero is a dash, because no
usage says something different from $0.00; a real amount under a cent shows as `<$0.01`
rather than rounding away to nothing.
