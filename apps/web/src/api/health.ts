export type ApiHealth = {
  status: string;
  service: string;
  database: string;
  schema: string;
};

type HealthResponse = {
  data: ApiHealth;
};

export async function fetchApiHealth(fetchImpl: typeof fetch = fetch): Promise<ApiHealth> {
  const response = await fetchImpl("/api/health");
  if (!response.ok) {
    throw new Error("API health check failed");
  }
  const body = (await response.json()) as HealthResponse;
  return body.data;
}
