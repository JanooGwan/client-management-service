type AndroidBridge = { postMessage(message: string): void; onmessage: ((event: MessageEvent<string>) => void) | null };
type AppleBridge = { postMessage(message: string): Promise<string> };
declare global {
  interface Window {
    MeetlyDevice?: AndroidBridge;
    webkit?: { messageHandlers?: { MeetlyDevice?: AppleBridge } };
  }
}

export const hasDevice = () => !!(window.MeetlyDevice || window.webkit?.messageHandlers?.MeetlyDevice);

function expectedResponse(message: string, response: string) {
  if (message.startsWith("xlsx:")) return ["saved", "cancelled", "failed"].includes(response);
  if (message === "push" || message === "refresh")
    return response.startsWith("token:") || ["denied", "unconfigured", "unavailable"].includes(response);
  return true;
}

export async function deviceRequest(message: string): Promise<string> {
  const ios = window.webkit?.messageHandlers?.MeetlyDevice;
  if (ios) return ios.postMessage(message);
  const android = window.MeetlyDevice;
  if (!android || android.onmessage) throw new Error("다른 작업을 마친 뒤 다시 시도해 주세요.");
  return new Promise((resolve, reject) => {
    // The Android document picker is user-driven; timing it out frees the shared reply slot too early.
    const timeout = message.startsWith("xlsx:") ? undefined : setTimeout(() => {
      android.onmessage = null;
      reject(new Error("응답 시간이 지났어요. 다시 시도해 주세요."));
    }, 120000);
    android.onmessage = event => {
      if (!expectedResponse(message, event.data)) return;
      if (timeout !== undefined) clearTimeout(timeout);
      android.onmessage = null;
      resolve(event.data);
    };
    try {
      android.postMessage(message);
    } catch (error) {
      if (timeout !== undefined) clearTimeout(timeout);
      android.onmessage = null;
      reject(error);
    }
  });
}
