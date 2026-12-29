/** Invoke a named test control on a real workerd Durable Object. */
export async function objectTest<T>(
  stub: DurableObjectStub,
  action: string,
  options: object = {},
): Promise<T> {
  const response = await stub.fetch(
    "https://object-test.internal/__savia_test",
    {
      method: "POST",
      body: JSON.stringify({ action, ...options }),
    },
  );
  if (!response.ok)
    throw new Error(`Durable Object test control failed: ${response.status}`);
  return (await response.json()) as T;
}
