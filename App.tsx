
import React, { useState, useCallback, useRef, useEffect } from 'react';
import { GoogleGenAI, Modality, LiveServerMessage } from '@google/genai';
import { AppState, TranscriptionSegment } from './types';
import { createPcmBlob } from './services/audioUtils';

// Constants
const MODEL_NAME = 'gemini-2.5-flash-native-audio-preview-12-2025';
const SAMPLE_RATE = 16000;

/** 
 * ADVANCED MYANMAR LINGUISTIC ENGINE PROMPT
 * Optimized for Unicode standard compliance and contextual spell-checking.
 */
const MYANMAR_SYSTEM_INSTRUCTION = `
You are the World's Leading Expert in Myanmar (Burmese) Linguistics and Real-time Stenography. 
Your mission is to transcribe spoken Burmese audio into flawless, high-standard Myanmar Unicode text.

CRITICAL LINGUISTIC RULES:
1. LOGICAL UNICODE ORDERING: Strictly follow the Unicode standard for Myanmar script. Even if visual rendering differs, the underlying character sequence must be: [Consonant] + [Medial] + [Vowel] + [Tone/Anusvara]. Specifically, the 'ေ' (e-vowel) character MUST be stored AFTER the consonant in the character string, despite appearing before it visually.
2. CONTEXTUAL SPELLING: Use the surrounding context to resolve phonetic ambiguities. For example, distinguish between 'ရ' and 'ယ', or 'တ' and 'ဌ' based on the intended word. Correct common phonetic slurs automatically (e.g., ensure 'ဘယ်လိုလဲ' is spelled correctly even if pronounced 'ဘလိုလဲ').
3. MEDIALS & STACKING: Correctly handle medials (ျ, ြ, ွ, ှ) and stacked consonants (ဆင့်စာ). Ensure they are encoded using the correct Unicode markers (U+1039 for stacking).
4. VERBATIM BUT CLEAN: Transcribe every meaningful word spoken. Ignore non-linguistic sounds, heavy breathing, or background noise. If the speaker stutters, output the intended complete word.
5. PUNCTUATION: Use the Myanmar comma ( ၊ ) for short pauses and the Myanmar full stop ( ။ ) for sentence endings. Do not use Western punctuation.
6. NO TRANSLATION: Do not translate to English. Keep everything in Myanmar script.
7. OUTPUT ONLY TEXT: Provide only the transcription segments. Do not provide any meta-commentary, greetings, or explanations.
`;

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  const [transcriptions, setTranscriptions] = useState<TranscriptionSegment[]>([]);
  const [currentDraft, setCurrentDraft] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll transcription
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcriptions, currentDraft]);

  const stopSession = useCallback(async () => {
    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      await audioContextRef.current.close();
      audioContextRef.current = null;
    }
    
    if (sessionPromiseRef.current) {
      const session = await sessionPromiseRef.current;
      session.close();
      sessionPromiseRef.current = null;
    }

    setAppState(AppState.IDLE);
  }, []);

  const startSession = useCallback(async () => {
    try {
      setAppState(AppState.CONNECTING);
      setErrorMessage(null);

      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: SAMPLE_RATE
        } 
      });
      streamRef.current = stream;

      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: SAMPLE_RATE });
      audioContextRef.current = audioCtx;

      const sessionPromise = ai.live.connect({
        model: MODEL_NAME,
        callbacks: {
          onopen: () => {
            setAppState(AppState.LISTENING);
            const source = audioCtx.createMediaStreamSource(stream);
            // 4096 buffer provides enough audio context for phoneme recognition
            const scriptProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;

            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createPcmBlob(inputData);
              
              sessionPromiseRef.current?.then((session) => {
                session.sendRealtimeInput({ media: pcmBlob });
              });
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(audioCtx.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            if (message.serverContent?.inputTranscription) {
              const text = message.serverContent.inputTranscription.text;
              setCurrentDraft(prev => prev + text);
            }

            if (message.serverContent?.turnComplete) {
              setCurrentDraft(prev => {
                const trimmed = prev.trim();
                if (trimmed) {
                  setTranscriptions(list => [
                    ...list,
                    {
                      id: crypto.randomUUID(),
                      text: trimmed,
                      timestamp: Date.now(),
                      type: 'user'
                    }
                  ]);
                }
                return '';
              });
            }
          },
          onerror: (e: any) => {
            console.error('Session Error:', e);
            setErrorMessage('အသံဖမ်းယူမှု အမှားတစ်ခု ဖြစ်ပွားခဲ့သည်။');
            stopSession();
          },
          onclose: () => {
            setAppState(AppState.IDLE);
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          systemInstruction: MYANMAR_SYSTEM_INSTRUCTION
        }
      });

      sessionPromiseRef.current = sessionPromise;

    } catch (err: any) {
      console.error(err);
      setErrorMessage('မိုက်ခရိုဖုန်းကို အသုံးမပြုနိုင်ပါ။');
      setAppState(AppState.IDLE);
    }
  }, [stopSession]);

  const copyAllText = () => {
    const fullText = transcriptions.map(t => t.text).join('\n');
    if (!fullText) return;
    navigator.clipboard.writeText(fullText);
    alert('မှတ်တမ်းအားလုံးကို ကူးယူပြီးပါပြီ။');
  };

  const saveAsWord = () => {
    if (transcriptions.length === 0) {
      alert('သိမ်းဆည်းရန် မှတ်တမ်းမရှိသေးပါ။');
      return;
    }

    const dateStr = new Date().toLocaleDateString();
    const content = transcriptions.map(t => `
      <div style="margin-bottom: 25px; border-left: 5px solid #4f46e5; padding-left: 20px; background-color: #f9fafb; padding-top: 15px; padding-bottom: 15px; border-radius: 0 10px 10px 0;">
        <p style="font-family: 'Padauk', 'Myanmar3', 'Unicode', sans-serif; font-size: 15pt; color: #1f2937; line-height: 1.9; margin: 0;">${t.text}</p>
        <p style="font-size: 9pt; color: #9ca3af; margin-top: 8px; font-weight: bold;">🕒 ${new Date(t.timestamp).toLocaleTimeString()}</p>
      </div>
    `).join('');

    const header = `
      <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head>
        <meta charset='utf-8'>
        <title>Myanmar Voice Record - ${dateStr}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Padauk&display=swap');
          body { font-family: 'Padauk', 'Arial Unicode MS', sans-serif; padding: 50px; background-color: white; }
          h1 { color: #4f46e5; font-size: 28pt; border-bottom: 3px solid #4f46e5; padding-bottom: 15px; font-weight: bold; }
          .footer { margin-top: 60px; font-size: 10pt; color: #6b7280; text-align: center; border-top: 1px solid #e5e7eb; padding-top: 20px; }
        </style>
      </head>
      <body>
        <h1 style="text-align: center;">Burmese Voice Scribe - အသံဖမ်းမှတ်တမ်း</h1>
        <p style="text-align: center; color: #4b5563; font-size: 12pt;">နေ့စွဲ: ${dateStr}</p>
        <div style="margin-top: 40px;">
          ${content}
        </div>
        <div class="footer">
          Generated by Burmese Voice Scribe AI Engine
        </div>
      </body>
      </html>
    `;

    const blob = new Blob(['\ufeff', header], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Myanmar_Voice_Record_${dateStr.replace(/\//g, '-')}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const clearAll = () => {
    if (confirm('မှတ်တမ်းအားလုံးကို အပြီးတိုင် ဖျက်လိုပါသလား?')) {
      setTranscriptions([]);
      setCurrentDraft('');
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-[#f3f4f6] text-slate-900 p-4 md:p-8">
      {/* App Header */}
      <header className="w-full max-w-4xl flex justify-between items-center mb-8 bg-white p-6 rounded-[2rem] shadow-md border border-slate-200">
        <div className="flex items-center gap-5">
          <div className="w-14 h-14 bg-indigo-600 rounded-3xl flex items-center justify-center text-white font-black text-3xl shadow-xl shadow-indigo-200 ring-4 ring-indigo-50">
            ဗ
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight leading-tight">Burmese Voice Scribe</h1>
            <p className="text-indigo-500 text-xs font-black uppercase tracking-[0.2em] myanmar-text mt-1">AI-Powered Myanmar Engine</p>
          </div>
        </div>
        <div className="flex gap-3">
          <button 
            onClick={copyAllText}
            className="p-3.5 rounded-2xl hover:bg-slate-50 transition-all text-slate-500 border border-slate-200 shadow-sm active:scale-95"
            title="Copy Text"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
            </svg>
          </button>
          <button 
            onClick={saveAsWord}
            className="p-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 transition-all text-white shadow-lg shadow-indigo-200 border-none active:scale-95"
            title="Export .doc"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
          </button>
          <button 
            onClick={clearAll}
            className="p-3.5 rounded-2xl hover:bg-red-50 transition-all text-red-500 border border-red-100 active:scale-95"
            title="Clear"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </div>
      </header>

      {/* Main Transcript Box */}
      <main className="w-full max-w-4xl flex-1 flex flex-col gap-6">
        <div 
          ref={scrollRef}
          className="flex-1 bg-white rounded-[3rem] p-10 md:p-16 shadow-2xl shadow-slate-300/30 overflow-y-auto max-h-[60vh] border border-slate-100 relative"
        >
          {transcriptions.length === 0 && !currentDraft && (
            <div className="h-full flex flex-col items-center justify-center text-center opacity-30">
              <div className="mb-8 p-10 bg-indigo-50 rounded-full scale-110">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-20 w-20 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                </svg>
              </div>
              <h2 className="myanmar-text text-3xl font-black text-slate-700 mb-3">စကားပြောရန် အသင့်ဖြစ်ပါသည်</h2>
              <p className="myanmar-text text-slate-500 text-lg">သင်၏အသံကို အဆင့်မြင့် AI က တိကျစွာ ပြောင်းလဲပေးပါမည်။</p>
            </div>
          )}

          <div className="space-y-12">
            {transcriptions.map((t) => (
              <div key={t.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700">
                <div className="relative pl-10 border-l-2 border-slate-100 group-hover:border-indigo-400 transition-colors">
                  <div className="absolute left-[-5px] top-4 w-2.5 h-2.5 rounded-full bg-slate-200 group-hover:bg-indigo-500 transition-colors"></div>
                  <p className="myanmar-text text-[1.8rem] text-slate-800 leading-[2.1] font-medium tracking-tight">
                    {t.text}
                  </p>
                  <div className="mt-4 flex items-center gap-4">
                    <span className="text-[11px] text-slate-400 font-black uppercase tracking-[0.2em] bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-100">
                      {new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <button 
                      onClick={() => {
                        navigator.clipboard.writeText(t.text);
                        // Add some visual feedback if needed
                      }}
                      className="opacity-0 group-hover:opacity-100 transition-opacity p-2 text-indigo-500 hover:bg-indigo-50 rounded-lg"
                      title="Copy segment"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            ))}
            
            {currentDraft && (
              <div className="pl-10 relative border-l-2 border-indigo-200">
                <div className="absolute left-[-5px] top-4 w-2.5 h-2.5 rounded-full bg-indigo-500 animate-pulse"></div>
                <p className="myanmar-text text-[1.8rem] text-indigo-600 leading-[2.1] italic opacity-80 animate-in fade-in duration-300">
                  {currentDraft}
                  <span className="inline-block w-1.5 h-9 bg-indigo-600 ml-2 animate-pulse align-middle rounded-full"></span>
                </p>
              </div>
            )}
          </div>
        </div>

        {errorMessage && (
          <div className="bg-red-50 border-l-4 border-red-500 text-red-700 px-8 py-5 rounded-[1.5rem] text-lg myanmar-text font-black animate-bounce shadow-lg flex items-center gap-4">
            <span className="text-2xl">⚠️</span>
            {errorMessage}
          </div>
        )}
      </main>

      {/* Control Footer */}
      <footer className="w-full max-w-4xl mt-10 sticky bottom-8">
        <div className="bg-white/90 backdrop-blur-3xl px-14 py-10 rounded-[4rem] shadow-[0_30px_60px_-15px_rgba(0,0,0,0.1)] border border-white flex items-center justify-between">
          <div className="hidden lg:block">
            <h3 className="text-[11px] font-black uppercase tracking-[0.5em] text-slate-400 mb-2">Engine Mode</h3>
            <p className="myanmar-text font-black text-slate-800 text-lg">အဆင့်မြင့် လျှပ်စစ်ဖမ်းယူမှု (Pro Engine)</p>
          </div>

          <button
            onClick={appState === AppState.LISTENING ? stopSession : startSession}
            disabled={appState === AppState.CONNECTING}
            className={`
              relative flex items-center justify-center w-28 h-28 rounded-full transition-all duration-700 transform 
              hover:scale-105 active:scale-95 shadow-[0_20px_50px_rgba(0,0,0,0.1)]
              ${appState === AppState.LISTENING 
                ? 'bg-red-600 text-white shadow-red-200' 
                : 'bg-indigo-600 text-white shadow-indigo-200'}
              ${appState === AppState.CONNECTING ? 'opacity-50 cursor-wait' : ''}
            `}
          >
            {appState === AppState.CONNECTING ? (
              <div className="w-10 h-10 border-[5px] border-white/30 border-t-white rounded-full animate-spin"></div>
            ) : appState === AppState.LISTENING ? (
              <svg xmlns="http://www.w3.org/2000/svg" className="h-14 w-14" viewBox="0 0 20 20" fill="currentColor">
                <rect x="5" y="5" width="10" height="10" rx="3" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" className="h-14 w-14" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
              </svg>
            )}

            {appState === AppState.LISTENING && (
              <>
                <div className="absolute inset-[-10px] rounded-full animate-ping bg-red-400/20 -z-10"></div>
                <div className="absolute inset-[-30px] rounded-full animate-pulse bg-red-400/5 -z-20 scale-150"></div>
              </>
            )}
          </button>

          <div className="flex flex-col text-right min-w-[180px]">
            <span className="text-[11px] font-black uppercase tracking-[0.5em] text-slate-400 mb-2">Live Status</span>
            <div className={`flex items-center justify-end gap-3 font-black myanmar-text text-lg ${appState === AppState.LISTENING ? 'text-red-600' : 'text-slate-700'}`}>
              {appState === AppState.LISTENING && <span className="w-3 h-3 rounded-full bg-red-600 animate-ping"></span>}
              {appState === AppState.IDLE && 'အသင့်ဖြစ်သည်'}
              {appState === AppState.CONNECTING && 'ပြင်ဆင်နေသည်...'}
              {appState === AppState.LISTENING && 'နားထောင်နေသည်...'}
            </div>
          </div>
        </div>
        
        <div className="mt-10 flex flex-col items-center gap-3">
          <p className="text-[10px] text-slate-500 uppercase tracking-[0.6em] font-black">Powered by Gemini 2.5 Flash Native Audio Engine</p>
          <div className="flex gap-2">
            <div className="w-1.5 h-1.5 bg-indigo-300 rounded-full"></div>
            <div className="w-1.5 h-1.5 bg-indigo-400 rounded-full"></div>
            <div className="w-1.5 h-1.5 bg-indigo-500 rounded-full"></div>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
