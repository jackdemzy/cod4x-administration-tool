// A value that may come from a request, as one log line: line breaks are removed so none can start a forged entry.
export const oneLine = value => String(value).replace(/\n|\r/g, '');
