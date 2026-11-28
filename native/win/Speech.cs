// Talking on this PC: Windows' own recogniser turns speech into text on the PC, and its voices read replies aloud.
// With the wake word on, it listens only for "Hey Kestrel" and nothing else leaves the helper until it hears it.
using System;
using System.Collections.Generic;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Threading;

static class Speech {
  static readonly object Gate = new object();
  static SpeechRecognitionEngine ears; static SpeechSynthesizer voice; static Prompt current; static object sayId;

  static void Event(Dictionary<string, object> e) { Program.Send(e); }
  internal static void Listen(bool on, bool wake) {
    lock (Gate) {
      Stop();
      if (!on) return;
      SpeechRecognitionEngine e;
      try { e = new SpeechRecognitionEngine(); } catch (Exception) { throw new Fail("Windows speech recognition isn't installed: add a speech language in Settings > Time & language > Speech."); }
      if (wake) e.LoadGrammar(new Grammar(new GrammarBuilder(new Choices("hey kestrel", "hi kestrel", "okay kestrel"))));
      else e.LoadGrammar(new DictationGrammar());
      try { e.SetInputToDefaultAudioDevice(); } catch (Exception) { e.Dispose(); throw new Fail("No microphone found."); }
      e.InitialSilenceTimeout = TimeSpan.FromSeconds(8); e.EndSilenceTimeout = TimeSpan.FromSeconds(1.2);
      if (!wake) e.SpeechHypothesized += delegate (object s, SpeechHypothesizedEventArgs a) { Event(new Dictionary<string, object> { { "event", "heard" }, { "text", a.Result.Text }, { "final", false } }); };
      e.RecognizeCompleted += delegate (object s, RecognizeCompletedEventArgs a) {
        if (s != ears) return; // stopped or replaced
        if (wake) {
          if (a.Result != null && a.Result.Confidence > 0.6) { Done(s); Event(new Dictionary<string, object> { { "event", "talk" } }); }
          else ThreadPool.QueueUserWorkItem(delegate { lock (Gate) if (s == ears) try { ears.RecognizeAsync(RecognizeMode.Single); } catch (InvalidOperationException) { } });
          return;
        }
        Done(s); Event(new Dictionary<string, object> { { "event", "heard" }, { "text", a.Result != null ? a.Result.Text : "" }, { "final", true } });
      };
      ears = e; e.RecognizeAsync(RecognizeMode.Single);
    }
  }
  static void Done(object s) { ThreadPool.QueueUserWorkItem(delegate { lock (Gate) if (s == ears) Stop(); }); }
  static void Stop() { var e = ears; ears = null; if (e != null) { try { e.RecognizeAsyncCancel(); } catch (Exception) { } e.Dispose(); } }

  /** Answers the request when the reading ends (or is cut short by the next one). */
  internal static void Say(object id, string text) {
    lock (Gate) {
      if (voice == null) { voice = new SpeechSynthesizer(); voice.SetOutputToDefaultAudioDevice(); voice.SpeakCompleted += delegate (object s, SpeakCompletedEventArgs a) { lock (Gate) if (a.Prompt == current) Answer(); }; }
      Answer(); voice.SpeakAsyncCancelAll();
      if (text.Length == 0) { Program.Send(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", new Dictionary<string, object>() } }); return; }
      sayId = id; current = voice.SpeakAsync(text);
    }
  }
  static void Answer() { object id = Interlocked.Exchange(ref sayId, null); if (id != null) Program.Send(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", new Dictionary<string, object>() } }); }
}
