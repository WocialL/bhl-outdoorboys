export const database = {
  async execAsync(_sql: string) {},
  async getFirstAsync(_sql: string, _params?: unknown[]) {
    return null as { v: string } | null;
  },
  async runAsync(_sql: string, _params?: unknown[]) {},
  async getAllAsync(_sql: string, _params?: unknown[]) {
    return [] as { raw: Uint8Array }[];
  },
};

export async function openDatabaseAsync(_name: string) {
  return database;
}
