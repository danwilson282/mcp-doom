// A time limit. Some of what a browser promises, it never does: Safari, asked
// to start a sound without a recent click, says neither yes nor no.

/** `promise`'s answer, or an error saying `late` if there's none after `ms`. */
export async function within<T>(promise: Promise<T>, ms: number, late: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(late)), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}
