/** Text that Postgres can store and a page can show: no control characters, and no half of a character. */
export const isStorable = (text: string) => text.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(text)
/** The same text without them, for words copied from elsewhere. Line breaks become spaces. */
export const storable = (text: string) =>
  text
    .toWellFormed()
    .replace(/[\t\n\r]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
