const timeFormatter = new Intl.DateTimeFormat("en-IE", {
  hour: "numeric",
  minute: "numeric",
});
const dateFormatter = new Intl.DateTimeFormat("en-IE", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function formatHistoryDate(value: Date | string | null | undefined) {
  const date = new Date(value ?? Date.now());
  return {
    dateTime: date.toISOString(),
    label: `${dateFormatter.format(date)} · ${timeFormatter.format(date)}`,
  };
}
