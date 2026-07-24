function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function retryWithBackoff(fn, {
  retries = 5,
  baseDelayMs = 500,
  maxDelayMs = 15000,
  shouldRetry = () => true,
} = {}) {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      attempt += 1;
      if (attempt > retries || !shouldRetry(err)) {
        throw err;
      }

      const retryAfterHeader = err?.response?.headers?.['retry-after'];
      let delay;
      if (retryAfterHeader) {
        const asSeconds = Number(retryAfterHeader);
        delay = !Number.isNaN(asSeconds)
          ? asSeconds * 1000
          : Math.max(0, new Date(retryAfterHeader).getTime() - Date.now());
      } else {
        const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
        delay = exp / 2 + Math.random() * (exp / 2); 
      }

      await sleep(delay);
    }
  }
}

module.exports = { retryWithBackoff, sleep };
