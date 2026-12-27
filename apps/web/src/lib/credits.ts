// Splitting a full-year weight such as 0.25 between terms takes three decimals.
const creditFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 3,
  useGrouping: false,
});

export function formatCredits(credits: number): string {
  return creditFormat.format(credits);
}
