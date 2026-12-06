export const registeredTasks = new Map<string, (body: { data?: unknown; error?: unknown }) => unknown>();

export function defineTask(name: string, callback: (body: { data?: unknown; error?: unknown }) => unknown) {
  registeredTasks.set(name, callback);
}
