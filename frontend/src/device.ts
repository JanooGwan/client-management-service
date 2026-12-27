type AndroidBridge = { postMessage(message: string): void; onmessage: ((event: MessageEvent<string>) => void) | null; requestIdsSupported?: boolean };
type AppleBridge = { postMessage(message: string): Promise<string> };
type AndroidRequestKind = "xlsx" | "push";
type AndroidRequest = {
  message: string;
  resolve(value: string): void;
  reject(error: Error): void;
  timedOut: boolean;
  timeout?: ReturnType<typeof setTimeout>;
  id?: number;
};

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

function responseKind(response: string): AndroidRequestKind | undefined {
  if (["saved", "cancelled", "failed"].includes(response)) return "xlsx";
  if (response.startsWith("token:") || ["denied", "unconfigured", "unavailable"].includes(response)) return "push";
}

const androidRequests: Partial<Record<AndroidRequestKind, AndroidRequest>> = {};
const androidRequestsById = new Map<number, AndroidRequest>();
let nextAndroidRequestId = 1;
let activeAndroidBridge: AndroidBridge | undefined;

function releaseAndroidBridge() {
  if (androidRequests.xlsx || androidRequests.push || !activeAndroidBridge) return;
  activeAndroidBridge.onmessage = null;
  activeAndroidBridge = undefined;
}

function handleAndroidResponse(response: string) {
  const numbered = /^(\d+)\|(.*)$/.exec(response);
  if (numbered) {
    const id = Number(numbered[1]);
    const result = numbered[2];
    const request = androidRequestsById.get(id);
    if (!request) return;
    const kind = responseKind(result);
    if (!kind || !expectedResponse(request.message, result)) return;
    if (request.timeout !== undefined) clearTimeout(request.timeout);
    androidRequestsById.delete(id);
    if (androidRequests[kind] === request) delete androidRequests[kind];
    releaseAndroidBridge();
    if (!request.timedOut) request.resolve(result);
    return;
  }

  const kind = responseKind(response);
  if (!kind) return;
  const request = androidRequests[kind];
  if (!request || request.id !== undefined || !expectedResponse(request.message, response)) return;
  if (request.timeout !== undefined) clearTimeout(request.timeout);
  delete androidRequests[kind];
  releaseAndroidBridge();
  if (!request.timedOut) request.resolve(response);
}

export async function deviceRequest(message: string): Promise<string> {
  const ios = window.webkit?.messageHandlers?.MeetlyDevice;
  if (ios) return ios.postMessage(message);
  const android = window.MeetlyDevice;
  if (!android) throw new Error("다른 작업을 마친 뒤 다시 시도해 주세요.");
  const kind: AndroidRequestKind = message.startsWith("xlsx:") ? "xlsx" : "push";
  if (androidRequests[kind]) {
    throw new Error(kind === "xlsx"
      ? "앞선 저장이 아직 끝나지 않았어요. 잠시 뒤 다시 시도하거나 앱을 다시 여세요."
      : "다른 작업을 마친 뒤 다시 시도해 주세요.");
  }
  if (activeAndroidBridge && activeAndroidBridge !== android)
    throw new Error("다른 작업을 마친 뒤 다시 시도해 주세요.");
  if (!activeAndroidBridge) {
    if (android.onmessage) throw new Error("다른 작업을 마친 뒤 다시 시도해 주세요.");
    activeAndroidBridge = android;
    android.onmessage = event => handleAndroidResponse(event.data);
  }
  return new Promise((resolve, reject) => {
    const request: AndroidRequest = {
      message,
      resolve,
      reject,
      timedOut: false,
      id: android.requestIdsSupported ? nextAndroidRequestId++ : undefined,
    };
    androidRequests[kind] = request;
    if (request.id !== undefined) androidRequestsById.set(request.id, request);
    request.timeout = setTimeout(() => {
      if (androidRequests[kind] !== request) return;
      request.timedOut = true;
      if (request.id !== undefined) {
        androidRequestsById.delete(request.id);
        delete androidRequests[kind];
        releaseAndroidBridge();
      } else if (kind === "push") {
        delete androidRequests.push;
        releaseAndroidBridge();
      } else {
        // 옛 앱 호환: 저장 응답이 끝내 오지 않으면 앱을 다시 열 때까지 엑셀 저장이 막힌다.
      }
      reject(new Error("응답 시간이 지났어요. 다시 시도해 주세요."));
    }, 120000);
    try {
      android.postMessage(request.id !== undefined ? `${request.id}|${message}` : message);
    } catch (error) {
      if (androidRequests[kind] === request) {
        if (request.timeout !== undefined) clearTimeout(request.timeout);
        delete androidRequests[kind];
        if (request.id !== undefined) androidRequestsById.delete(request.id);
        releaseAndroidBridge();
        reject(error);
      }
    }
  });
}
