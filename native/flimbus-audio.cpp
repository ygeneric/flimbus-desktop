#define WIN32_LEAN_AND_MEAN
#define INITGUID
#include <windows.h>
#include <initguid.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <propidl.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>

extern "C" HRESULT WINAPI ActivateAudioInterfaceAsync(LPCWSTR path, REFIID riid, PROPVARIANT *params, IActivateAudioInterfaceCompletionHandler *handler, IActivateAudioInterfaceAsyncOperation **op);

struct LoopbackParams {
  DWORD targetPid;
  int mode;
};

struct ActivationParams {
  int type;
  LoopbackParams loopback;
};

static const int RATE = 48000;
static const int CHANNELS = 2;
static const int BITS = 16;

class Handler : public IActivateAudioInterfaceCompletionHandler, public IAgileObject {
 public:
  LONG refs = 1;
  HANDLE done;
  HRESULT result = E_FAIL;
  IAudioClient *client = nullptr;

  Handler() { done = CreateEventW(nullptr, TRUE, FALSE, nullptr); }

  STDMETHODIMP QueryInterface(REFIID id, void **out) override {
    if (IsEqualIID(id, IID_IUnknown) || IsEqualIID(id, __uuidof(IActivateAudioInterfaceCompletionHandler))) *out = static_cast<IActivateAudioInterfaceCompletionHandler *>(this);
    else if (IsEqualIID(id, __uuidof(IAgileObject))) *out = static_cast<IAgileObject *>(this);
    else { *out = nullptr; return E_NOINTERFACE; }
    AddRef();
    return S_OK;
  }
  STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&refs); }
  STDMETHODIMP_(ULONG) Release() override {
    LONG n = InterlockedDecrement(&refs);
    if (n == 0) delete this;
    return n;
  }
  STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation *op) override {
    HRESULT inner = E_FAIL;
    IUnknown *unk = nullptr;
    HRESULT hr = op->GetActivateResult(&inner, &unk);
    if (SUCCEEDED(hr) && SUCCEEDED(inner) && unk) {
      result = unk->QueryInterface(__uuidof(IAudioClient), reinterpret_cast<void **>(&client));
      unk->Release();
    } else {
      result = FAILED(hr) ? hr : inner;
    }
    SetEvent(done);
    return S_OK;
  }
};

static DWORD WINAPI watchStdin(LPVOID) {
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
  char buf[64];
  DWORD n = 0;
  while (ReadFile(in, buf, sizeof(buf), &n, nullptr) && n > 0) {
  }
  ExitProcess(0);
  return 0;
}

static void say(const char *text, HRESULT hr) {
  if (hr == S_OK) fprintf(stderr, "%s\n", text);
  else fprintf(stderr, "%s:%08lx\n", text, static_cast<unsigned long>(hr));
  fflush(stderr);
}

int main(int argc, char **argv) {
  DWORD pid = 0;
  int mode = 1;
  for (int i = 1; i + 1 < argc; i++) {
    if (!strcmp(argv[i], "--exclude-pid")) { pid = static_cast<DWORD>(strtoul(argv[i + 1], nullptr, 10)); mode = 1; }
    else if (!strcmp(argv[i], "--include-pid")) { pid = static_cast<DWORD>(strtoul(argv[i + 1], nullptr, 10)); mode = 0; }
  }
  if (!pid) { say("error:usage", E_INVALIDARG); return 2; }

  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (FAILED(hr)) { say("error:com", hr); return 3; }

  CreateThread(nullptr, 0, watchStdin, nullptr, 0, nullptr);

  ActivationParams params;
  memset(&params, 0, sizeof(params));
  params.type = 1;
  params.loopback.targetPid = pid;
  params.loopback.mode = mode;
  PROPVARIANT pv;
  memset(&pv, 0, sizeof(pv));
  pv.vt = VT_BLOB;
  pv.blob.cbSize = sizeof(params);
  pv.blob.pBlobData = reinterpret_cast<BYTE *>(&params);

  Handler *handler = new Handler();
  IActivateAudioInterfaceAsyncOperation *op = nullptr;
  hr = ActivateAudioInterfaceAsync(L"VAD\\Process_Loopback", __uuidof(IAudioClient), &pv, handler, &op);
  if (FAILED(hr)) { say("error:activate", hr); return 4; }
  if (WaitForSingleObject(handler->done, 6000) != WAIT_OBJECT_0) { say("error:timeout", E_FAIL); return 5; }
  if (FAILED(handler->result) || !handler->client) { say("error:client", handler->result); return 6; }
  IAudioClient *client = handler->client;

  WAVEFORMATEX fmt;
  memset(&fmt, 0, sizeof(fmt));
  fmt.wFormatTag = WAVE_FORMAT_PCM;
  fmt.nChannels = CHANNELS;
  fmt.nSamplesPerSec = RATE;
  fmt.wBitsPerSample = BITS;
  fmt.nBlockAlign = CHANNELS * BITS / 8;
  fmt.nAvgBytesPerSec = RATE * fmt.nBlockAlign;

  const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | 0x08000000;
  hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 400000, 0, &fmt, nullptr);
  if (FAILED(hr)) { say("error:init", hr); return 7; }

  HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  hr = client->SetEventHandle(ev);
  if (FAILED(hr)) { say("error:event", hr); return 8; }

  IAudioCaptureClient *capture = nullptr;
  hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void **>(&capture));
  if (FAILED(hr)) { say("error:service", hr); return 9; }

  hr = client->Start();
  if (FAILED(hr)) { say("error:start", hr); return 10; }
  say("ready", S_OK);

  HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
  const size_t cap = 1 << 16;
  BYTE *chunk = static_cast<BYTE *>(malloc(cap));
  for (;;) {
    DWORD w = WaitForSingleObject(ev, 1000);
    if (w != WAIT_OBJECT_0 && w != WAIT_TIMEOUT) break;
    size_t used = 0;
    for (;;) {
      UINT32 next = 0;
      if (FAILED(capture->GetNextPacketSize(&next)) || next == 0) break;
      BYTE *data = nullptr;
      UINT32 frames = 0;
      DWORD bufFlags = 0;
      if (FAILED(capture->GetBuffer(&data, &frames, &bufFlags, nullptr, nullptr))) break;
      size_t bytes = static_cast<size_t>(frames) * fmt.nBlockAlign;
      if (used + bytes > cap) {
        DWORD written = 0;
        if (!WriteFile(out, chunk, static_cast<DWORD>(used), &written, nullptr)) ExitProcess(0);
        used = 0;
      }
      if (bytes <= cap) {
        if (bufFlags & AUDCLNT_BUFFERFLAGS_SILENT) memset(chunk + used, 0, bytes);
        else memcpy(chunk + used, data, bytes);
        used += bytes;
      }
      capture->ReleaseBuffer(frames);
    }
    if (used) {
      DWORD written = 0;
      if (!WriteFile(out, chunk, static_cast<DWORD>(used), &written, nullptr)) break;
    }
  }
  client->Stop();
  return 0;
}
