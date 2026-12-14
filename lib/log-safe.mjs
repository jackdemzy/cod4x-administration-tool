// A value that may come from a request, as one log line: no line break can start a forged entry.
export const oneLine = value => String(value).replace(/\n|\r/g, ' ');
