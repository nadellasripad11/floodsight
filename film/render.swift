// FloodSight demo-film renderer: loads the app with ?film in an offscreen WebKit view,
// steps the shot director frame by frame on the virtual clock (each frame waits until the
// photoreal 3D tiles for that view have loaded), snapshots at 2x and writes H.264 directly.
//
//   render shot   <url> <out.mp4> <shot> [fps=60] [cssW=1440] [cssH=810] [outW=2560] [outH=1440]
//   render stills <url> <outdir> <shot> <t1,t2,...> [fps=60] [cssW=1440] [cssH=810] [outW=2560] [outH=1440]
//
// Build: swiftc -O film/render.swift -o film/render
import AppKit
import WebKit
import AVFoundation
import CoreVideo

setvbuf(stdout, nil, _IONBF, 0)
let args = CommandLine.arguments
func arg(_ i: Int, _ d: String) -> String { i < args.count ? args[i] : d }
let mode = arg(1, "")

final class Log: NSObject, WKScriptMessageHandler {
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    if let s = m.body as? String { print("  [page]", s.prefix(400)) }
  }
}

final class Film: NSObject, WKNavigationDelegate {
  var web: WKWebView!
  var win: NSWindow!
  let cssW: Int, cssH: Int
  var onReady: (() -> Void)?
  var started = false

  init(url: URL, cssW: Int, cssH: Int) {
    self.cssW = cssW; self.cssH = cssH
    super.init()
    let cfg = WKWebViewConfiguration()
    let uc = WKUserContentController()
    uc.add(Log(), name: "log")
    uc.addUserScript(WKUserScript(source: """
      ['error','warn'].forEach(k => { const o = console[k]; console[k] = (...a) => {
        try { webkit.messageHandlers.log.postMessage(k + ': ' + a.map(x => typeof x === 'string' ? x : (x && x.stack) || String(x)).join(' ')); } catch (e) {}
        o.apply(console, a); }; });
      window.addEventListener('error', e => webkit.messageHandlers.log.postMessage('uncaught: ' + e.message + ' @' + e.filename + ':' + e.lineno));
      window.addEventListener('unhandledrejection', e => webkit.messageHandlers.log.postMessage('rejection: ' + (e.reason && (e.reason.stack || e.reason))));
      """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    cfg.userContentController = uc
    // an offscreen window counts as a hidden page: switch off WebKit's timer throttling and process suppression
    for sel in ["_setHiddenPageDOMTimerThrottlingEnabled:", "_setHiddenPageDOMTimerThrottlingAutoIncreases:",
                "_setPageVisibilityBasedProcessSuppressionEnabled:", "_setBackgroundTimerThrottlingEnabled:"] {
      let key = String(sel.dropFirst(4).dropLast()).prefix(1).lowercased() + String(sel.dropFirst(5).dropLast())
      if cfg.preferences.responds(to: Selector((sel))) { cfg.preferences.setValue(false, forKey: key); print("pref off:", key) }
    }
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: cssW, height: cssH), configuration: cfg)
    win = NSWindow(contentRect: NSRect(x: -10000, y: -10000, width: cssW, height: cssH),
                   styleMask: [.borderless], backing: .buffered, defer: false)
    win.contentView = web
    win.orderBack(nil)
    web.navigationDelegate = self
    web.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60))
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) { if !self.started { print("load timeout; booting anyway"); self.boot() } }
  }
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { print("loaded"); boot() }
  func boot() {
    if started { return }; started = true
    js("return await window.__film.boot();") { _ in print("booted"); self.onReady?() }
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { print("WEB PROCESS TERMINATED (crash or memory kill)"); exit(5) }
  func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { print("nav fail", e); exit(2) }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { print("nav fail", e); exit(2) }

  func js(_ code: String, _ a: [String: Any] = [:], _ done: @escaping (Any?) -> Void) {
    web.callAsyncJavaScript(code, arguments: a, in: nil, in: .page) { r in
      switch r {
      case .success(let v): done(v)
      case .failure(let e): print("js error:", e); exit(4)
      }
    }
  }
  func snap(_ done: @escaping (CGImage) -> Void) {
    let c = WKSnapshotConfiguration()
    c.snapshotWidth = NSNumber(value: cssW)
    c.afterScreenUpdates = true
    web.takeSnapshot(with: c) { img, e in
      guard let img = img else { print("snapshot failed", e as Any); exit(3) }
      var rect = NSRect(origin: .zero, size: img.size)
      done(img.cgImage(forProposedRect: &rect, context: nil, hints: nil)!)
    }
  }
}

let cs = CGColorSpace(name: CGColorSpace.sRGB)!
func draw(_ img: CGImage, into ctx: CGContext, _ w: Int, _ h: Int) {
  ctx.interpolationQuality = .high
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
}
func writePNG(_ img: CGImage, _ w: Int, _ h: Int, _ path: String) {
  let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs,
                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  draw(img, into: ctx, w, h)
  let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let url = URL(string: arg(2, ""))!
let shot = arg(4, "probe")

switch mode {
case "stills":
  let times = arg(5, "0").split(separator: ",").map { Double($0)! }
  let fps = Int(arg(6, "60"))!, cssW = Int(arg(7, "1440"))!, cssH = Int(arg(8, "810"))!
  let W = Int(arg(9, "2560"))!, H = Int(arg(10, "1440"))!
  let outdir = arg(3, ".")
  try? FileManager.default.createDirectory(atPath: outdir, withIntermediateDirectories: true)
  let f = Film(url: url, cssW: cssW, cssH: cssH)
  let targets = Set(times.map { Int(($0 * Double(fps)).rounded()) })
  let last = targets.max() ?? 0
  var i = 0; let start = Date()
  func step() {
    if i > last { print(String(format: "stills done in %.1fs", Date().timeIntervalSince(start))); exit(0) }
    let want = targets.contains(i)
    f.js("return JSON.stringify(await window.__film.next(w));", ["w": want]) { v in
      if want {
        f.snap { img in
          let t = Double(i) / Double(fps)
          writePNG(img, W, H, outdir + "/" + shot + String(format: "-%06.2f.png", t))
          print(String(format: "still t=%.2f  %@  %.1fs", t, String(describing: v ?? ""), Date().timeIntervalSince(start)))
          i += 1; step()
        }
      } else { i += 1; step() }
    }
  }
  f.onReady = {
    f.js("return await window.__film.begin(s, fps);", ["s": shot, "fps": fps]) { d in print("shot", shot, "dur", d ?? ""); step() }
  }
case "shot":
  let out = arg(3, "out.mp4")
  let fps = Int(arg(5, "60"))!, cssW = Int(arg(6, "1440"))!, cssH = Int(arg(7, "810"))!
  let W = Int(arg(8, "2560"))!, H = Int(arg(9, "1440"))!
  try? FileManager.default.removeItem(atPath: out)
  let writer = try! AVAssetWriter(outputURL: URL(fileURLWithPath: out), fileType: .mp4)
  let settings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
    AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 70_000_000, AVVideoMaxKeyFrameIntervalKey: fps,
                                      AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                                      AVVideoExpectedSourceFrameRateKey: fps]]
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
  input.expectsMediaDataInRealTime = false
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H])
  writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
  let f = Film(url: url, cssW: cssW, cssH: cssH)
  var n = 0, i = 0; let start = Date(); var slow = 0
  func step() {
    if i >= n {
      input.markAsFinished()
      f.js("return window.__film.sheet();") { v in
        if let str = v as? String { try? str.write(toFile: out.replacingOccurrences(of: ".mp4", with: ".json"), atomically: true, encoding: .utf8) }
        writer.finishWriting { print(String(format: "shot done: %d frames in %.1fs (%d slow tile waits)", n, Date().timeIntervalSince(start), slow)); exit(0) }
      }
      return
    }
    f.js("return JSON.stringify(await window.__film.next(true));") { v in
      if let str = v as? String, let d = try? JSONSerialization.jsonObject(with: Data(str.utf8)) as? [String: Any], let w = d["waited"] as? Double, w < 0 || w > 3000 { slow += 1 }
      f.snap { img in
        var pb: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
        CVPixelBufferLockBaseAddress(pb!, [])
        let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: W, height: H, bitsPerComponent: 8,
                            bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: cs,
                            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
        draw(img, into: ctx, W, H)
        CVPixelBufferUnlockBaseAddress(pb!, [])
        func push() {
          if input.isReadyForMoreMediaData {
            adaptor.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: CMTimeScale(fps)))
            if i % 30 == 0 { print(String(format: "frame %d/%d  %@  %.1fs", i, n, String(describing: v ?? ""), Date().timeIntervalSince(start))) }
            i += 1; step()
          } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.005) { push() } }
        }
        push()
      }
    }
  }
  f.onReady = {
    f.js("return await window.__film.begin(s, fps);", ["s": shot, "fps": fps]) { d in
      let dur = (d as? Double) ?? 1
      n = Int((dur * Double(fps)).rounded()); print("shot", shot, "dur", dur, "frames", n); step()
    }
  }
default:
  print("usage: render shot|stills ..."); exit(1)
}
app.run()
