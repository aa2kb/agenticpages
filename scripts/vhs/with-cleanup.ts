const signals = ["SIGHUP", "SIGINT", "SIGTERM"] as const;

/** Does work and then always cleans up once, also when it fails or a signal such as Ctrl-C stops the script. */
export async function withCleanup(
  cleanUp: () => Promise<void>,
  work: () => Promise<void>,
): Promise<void> {
  let cleaning: Promise<void> | undefined;
  const cleanUpOnce = async (): Promise<void> => {
    cleaning ??= cleanUp();
    await cleaning;
  };
  const stop = async (): Promise<void> => {
    try {
      await cleanUpOnce();
    } finally {
      process.exit(1);
    }
  };
  const onSignal = (): void => {
    void stop();
  };
  for (const signal of signals) process.on(signal, onSignal);
  try {
    await work();
  } finally {
    await cleanUpOnce();
    for (const signal of signals) process.off(signal, onSignal);
  }
}
