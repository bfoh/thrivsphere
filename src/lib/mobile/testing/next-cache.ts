/** Stands in for next/cache: outside Next there are no saved pages to refresh. */
export const revalidatePath = () => {};
export const revalidateTag = () => {};
export const unstable_cache = <T>(work: T) => work;
