const sleep = (ms, signal) => {
    if (signal?.aborted) {
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };

        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);

        signal?.addEventListener("abort", onAbort, { once: true });
    });
};

module.exports = sleep;