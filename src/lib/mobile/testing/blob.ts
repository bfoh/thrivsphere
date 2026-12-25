/** Stands in for the private file store: every file is the same short text. */
export const get = async () => ({ stream: new Blob(["A made-up document."]).stream(), blob: { contentType: "text/plain" } });
export const put = async () => ({ pathname: "made-up" });
export const del = async () => {};
