export function assertSeedAllowed(nodeEnv: string | undefined) {
  if (nodeEnv !== "development" && nodeEnv !== "test") {
    throw new Error("The seed command is available only when NODE_ENV is explicitly set to development or test.");
  }
}
