// Talking on this Mac: Apple's recogniser turns speech into text (on the Mac itself where the language allows), and
// Apple's voices read replies aloud. With the wake word on, it listens quietly for "Hey Kestrel" and nothing else
// leaves the helper until it hears it.
import AVFoundation
import Speech

@MainActor final class Listener {
  static let shared = Listener()
  let engine = AVAudioEngine()
  var task: SFSpeechRecognitionTask?, request: SFSpeechAudioBufferRecognitionRequest?, quiet: Timer?, wake = false, tapped = false, said = ""

  func allowed() async throws {
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined { _ = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } } }
    guard SFSpeechRecognizer.authorizationStatus() == .authorized else { throw Fail("Speech Recognition is off for Kestrel: turn it on in System Settings > Privacy & Security > Speech Recognition.") }
    guard await AVCaptureDevice.requestAccess(for: .audio) else { throw Fail("The microphone is off for Kestrel: turn it on in System Settings > Privacy & Security > Microphone.") }
  }
  func start(wake: Bool) async throws {
    stop(); try await allowed()
    guard let rec = SFSpeechRecognizer(), rec.isAvailable else { throw Fail("Speech recognition isn't available for this Mac's language.") }
    let r = SFSpeechAudioBufferRecognitionRequest(); r.shouldReportPartialResults = true
    if rec.supportsOnDeviceRecognition { r.requiresOnDeviceRecognition = true }
    let input = engine.inputNode, format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0, format.sampleRate > 0 else { throw Fail("No microphone found.") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { b, _ in r.append(b) }; tapped = true
    engine.prepare(); try engine.start()
    self.wake = wake; said = ""; request = r
    task = rec.recognitionTask(with: r) { res, err in
      let text = res?.bestTranscription.formattedString, done = res?.isFinal == true || err != nil
      Task { @MainActor in self.heard(text, done: done) }
    }
  }
  func heard(_ text: String?, done: Bool) {
    if wake {
      if let t = text, isWake(t) { stop(); send(["event": "talk"]); return }
      if done { stop(); Task { try? await Task.sleep(nanoseconds: 300_000_000); try? await self.start(wake: true) } } // one take ends after a while: listen again
      return
    }
    if let t = text, t != said { said = t; send(["event": "heard", "text": t, "final": false]) }
    quiet?.invalidate()
    if done { finish(); return }
    quiet = Timer.scheduledTimer(withTimeInterval: said.isEmpty ? 8 : 1.4, repeats: false) { _ in Task { @MainActor in self.finish() } } // a pause ends what was said
  }
  func finish() { let t = said; stop(); send(["event": "heard", "text": t, "final": true]) }
  func stop() {
    quiet?.invalidate(); quiet = nil; task?.cancel(); task = nil; request?.endAudio(); request = nil
    if engine.isRunning { engine.stop() }
    if tapped { engine.inputNode.removeTap(onBus: 0); tapped = false }
  }
}

/** "Hey Kestrel" (or hi, okay) at the start of something said; the name alone in a sentence doesn't wake it. */
func isWake(_ t: String) -> Bool {
  let words = t.lowercased().split(whereSeparator: { !$0.isLetter }).map(String.init)
  return zip(words, words.dropFirst()).contains { ["hey", "hi", "okay", "ok"].contains($0) && ["kestrel", "kestral", "kestrels"].contains($1) }
}

@MainActor final class Speaker: NSObject, AVSpeechSynthesizerDelegate {
  static let shared = Speaker()
  let synth = AVSpeechSynthesizer()
  var done: CheckedContinuation<Void, Never>?
  func say(_ text: String) async {
    stop()
    guard !text.isEmpty else { return }
    synth.delegate = self
    await withCheckedContinuation { c in done = c; synth.speak(AVSpeechUtterance(string: text)) }
  }
  func stop() { if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }; end() }
  func end() { done?.resume(); done = nil }
  nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { Task { @MainActor in self.end() } }
  nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { Task { @MainActor in self.end() } }
}
