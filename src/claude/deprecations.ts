// Anthropic's deprecation notices for the models Purser uses (AI-governance review, v1.7.0): the owner records a notice
// here when Anthropic announces one (by e-mail to the account, or on its model deprecations page), with the date the
// model retires. The health page's deprecation_notice monitor (src/dashboard/health.ts) raises SEV-3 within its warning
// window and SEV-2 once the date has passed, for any model on the evaluated list (src/claude/models.ts). Nothing reads
// Anthropic's page automatically: an empty list means no notice has been recorded, not that none exists.

export interface ModelRetirement {
  model: string;
  /** The retirement date Anthropic announced, YYYY-MM-DD. */
  retires: string;
  /** Where the notice was read (a URL or "e-mail of <date>"). */
  notice: string;
}

export const MODEL_RETIREMENTS: readonly ModelRetirement[] = [];
