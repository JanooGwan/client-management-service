import SwiftUI
import WebKit
import ContactsUI

@main
struct MeetlyApp: App {
    @UIApplicationDelegateAdaptor(NotificationDelegate.self) var notifications
    var body: some Scene {
        WindowGroup { MeetlyBrowser() }
    }
}

private let home = URL(string: "https://meetly.r-e.kr/")!

func trusted(_ url: URL?) -> Bool {
    guard let url else { return false }
    return url.scheme == "https" && url.host == home.host && url.port == nil &&
        url.user == nil && url.password == nil
}

struct MeetlyBrowser: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> BrowserController { BrowserController() }
    func updateUIViewController(_ controller: BrowserController, context: Context) {}
}

final class BrowserController: UIViewController, WKNavigationDelegate, CNContactPickerDelegate {
    private var web: WKWebView!
    private var pendingID: String?

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(DeviceBridge(self), contentWorld: .page, name: "MeetlyDevice")
        if let file = Bundle.main.url(forResource: "contact-picker", withExtension: "js"),
           let script = try? String(contentsOf: file, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(
                source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        ])
        web.load(URLRequest(url: home))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if trusted(url), action.targetFrame != nil {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard let url, trusted(webView.url), action.sourceFrame.isMainFrame,
              action.targetFrame?.isMainFrame == true else { return }
        if url.scheme == "meetly-app", url.host == "contacts",
           UUID(uuidString: url.lastPathComponent) != nil, pendingID == nil {
            pendingID = url.lastPathComponent
            let picker = CNContactPickerViewController()
            picker.delegate = self
            picker.displayedPropertyKeys = [CNContactPhoneNumbersKey]
            present(picker, animated: true)
        } else if action.navigationType == .linkActivated, ["tel", "mailto"].contains(url.scheme ?? "") {
            UIApplication.shared.open(url)
        }
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
        let records = contacts.map { contact in
            ["name": [CNContactFormatter.string(from: contact, style: .fullName) ?? contact.organizationName],
             "tel": contact.phoneNumbers.map { $0.value.stringValue }]
        }
        deliver(records)
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) { deliver(nil) }

    private func deliver(_ records: [[String: [String]]]?) {
        guard let id = pendingID else { return }
        pendingID = nil
        guard trusted(web.url) else { return }
        web.callAsyncJavaScript("window.meetlyContactResult?.(id, records)",
                                arguments: ["id": id, "records": records as Any? ?? NSNull()],
                                in: nil, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled || presentedViewController != nil { return }
        let alert = UIAlertController(title: "Meetly에 연결할 수 없습니다.", message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "다시 연결", style: .default) { _ in
            webView.load(URLRequest(url: home))
        })
        present(alert, animated: true)
    }
}
