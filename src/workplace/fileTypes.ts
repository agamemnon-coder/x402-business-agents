/** The file types a workplace inbox fetches (by name or declared type); the inbox decides on the bytes. */
export function invoiceLike(filename: string, mime: string): boolean {
  return /\.(pdf|xml|jpe?g|png)$/i.test(filename) || /^(application\/pdf|application\/xml|text\/xml|image\/jpeg|image\/png)$/i.test(mime.split(";")[0]!.trim());
}
