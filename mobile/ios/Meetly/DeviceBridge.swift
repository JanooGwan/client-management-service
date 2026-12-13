import UIKit
import WebKit
import UserNotifications
import FirebaseCore
import FirebaseMessaging

@MainActor
final class NotificationDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static var pending: ((String) -> Void)?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if Bundle.main.url(forResource: "GoogleService-Info", withExtension: "plist") != nil {
            FirebaseApp.configure()
            Messaging.messaging().isAutoInitEnabled = false
            UNUserNotificationCenter.current().delegate = self
        }
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
        completion([.banner, .sound])
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Messaging.messaging().apnsToken = token
        guard let reply = Self.pending else { return }
        Self.pending = nil
        Messaging.messaging().token { value, _ in
            DispatchQueue.main.async { reply(value.map { "token:" + $0 } ?? "unavailable") }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Self.pending?("unavailable")
        Self.pending = nil
    }

    static func request(prompt: Bool, reply: @escaping (String) -> Void) async {
        guard FirebaseApp.app() != nil else { reply("unconfigured"); return }
        let center = UNUserNotificationCenter.current()
        if prompt {
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else {
                reply("denied")
                return
            }
        }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized else { reply("denied"); return }
        guard pending == nil else { reply("unavailable"); return }
        pending = reply
        UIApplication.shared.registerForRemoteNotifications()
    }
}

@MainActor
final class DeviceBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var controller: UIViewController?
    init(_ controller: UIViewController) { self.controller = controller }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, trusted(message.frameInfo.request.url),
              trusted(message.webView?.url), let body = message.body as? String, let controller else {
            replyHandler("failed", nil)
            return
        }
        if body == "push" || body == "refresh" {
            Task { await NotificationDelegate.request(prompt: body == "push") { replyHandler($0, nil) } }
            return
        }
        guard body.hasPrefix("xlsx:"), body.utf8.count <= 16000005,
              let data = Data(base64Encoded: String(body.dropFirst(5))),
              controller.presentedViewController == nil else { replyHandler("failed", nil); return }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let file = dir.appendingPathComponent("Meetly-고객명단.xlsx")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            try? FileManager.default.removeItem(at: dir)
            replyHandler("failed", nil)
            return
        }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = controller.view
        share.popoverPresentationController?.sourceRect = controller.view.bounds
        share.completionWithItemsHandler = { _, saved, _, error in
            try? FileManager.default.removeItem(at: dir)
            replyHandler(error != nil ? "failed" : (saved ? "saved" : "cancelled"), nil)
        }
        controller.present(share, animated: true)
    }
}
