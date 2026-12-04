// The few Chrome extension APIs this extension uses (no @types/chrome dependency).
declare namespace chrome {
  namespace runtime {
    const id: string;
    function getURL(path: string): string;
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    interface MessageSender { id?: string; origin?: string; url?: string; frameId?: number; tab?: { id?: number; windowId?: number } }
    const onMessage: { addListener(cb: (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | void): void };
  }
  namespace storage {
    const local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
  }
  namespace tabs {
    function update(id: number, o: { url: string }): Promise<unknown>;
  }
  namespace windows {
    function create(o: { url: string; type: "popup"; width: number; height: number; focused?: boolean }): Promise<{ id?: number; tabs?: { id?: number }[] }>;
    function update(id: number, o: { focused?: boolean }): Promise<unknown>;
    function remove(id: number): Promise<void>;
    const onRemoved: { addListener(cb: (windowId: number) => void): void };
  }
}
