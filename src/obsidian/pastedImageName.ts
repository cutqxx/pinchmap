function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/** "Pasted image YYYYMMDDHHmmss.<extension>" in local time, the name Obsidian gives an image pasted into a note. */
export function pastedImageName(now: Date, extension: string): string {
  const stamp = [now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(twoDigits)
    .join("");
  return `Pasted image ${now.getFullYear()}${stamp}.${extension}`;
}
