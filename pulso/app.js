"use strict";

const byId = id => document.getElementById(id);
const inputs = ["work", "rest", "series"].map(byId);
const video = byId("video");
const training = byId("training");
const status = byId("cameraStatus");
const native = window.PulsoAndroid;
const nativeToken = document.querySelector('meta[name="pulso-bridge"]')?.content;
let config = [30, 10, 4];
let mode = "interval";
let phase = "Treino";
let round = 1;
let remaining = 30000;
let running = false;
let countdownDeadline = 0;
let started = false;
let cameraBusy = false;
let capturePreparing = false;
let microphoneStream;
let timerStartVersion = 0;
let anchor = 0;
let audioContext;
let displayedTime = "";
let ringOpacity = 1;
let restWarning = false;
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let musicBus;
let musicSource;
let updateMusicHint;
let recordingHasMusicTrack = false;
let playerVersion = 0;
let downloadableAudio;
const downloadButtons = ["downloadAudioOnly", "downloadAudioForRecording", "prepareDownload"].map(byId);
let stream;
let recorder;
let restartTake = false;
let facing = "user";
let recordingFrame = 0;
let recordingSince = 0;
let recordedDuration = 0;
let queuedWorkoutAudio;
let youtubeVisibility;
let micAnalyser;
let micSamples;
let lastMeterUpdate = 0;
let heardMicAt = -Infinity;
let downloadURL;
let recordedOnAndroid = Boolean(native?.hasRecording(nativeToken));
let backgroundURL;
let musicURL;

function format(seconds) {
  const pad = n => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = hours ? Math.floor(seconds / 60) % 60 : Math.floor(seconds / 60);
  return (hours ? pad(hours) + ":" : "") + pad(minutes) + ":" + pad(seconds % 60);
}

function render(now = performance.now()) {
  const elapsed = running ? Math.max(0, now - anchor) : 0;
  const value = mode === "interval" ? Math.max(0, remaining - elapsed) : remaining + elapsed;
  const seconds = mode === "interval" ? Math.ceil(value / 1000) : Math.floor(value / 1000);
  const duration = config[phase === "Descanso" ? 1 : 0] * 1000;
  const progress = mode === "interval" ? 100 * value / Math.max(1, duration) : 100 * (value % 60000) / 60000;
  const series = mode === "interval" ? "Série " + round + " de " + config[2] : "";
  const time = format(seconds);
  const preparing = Boolean(countdownDeadline);
  const label = preparing ? "Prepare-se" : phase;
  if (byId("phase").textContent !== label) byId("phase").textContent = label;
  byId("time").textContent = preparing ? String(Math.max(1, Math.ceil((countdownDeadline - now) / 1000))) : time;
  byId("round").textContent = preparing ? "" : series;
  byId("dial").style.setProperty("--progress", progress + "%");
  restWarning = running && phase === "Descanso" && value > 0 && value <= 10000;
  ringOpacity = restWarning && !reducedMotion?.matches && value % 1000 > 0 && value % 1000 <= 420 ? 0.17 : 1;
  byId("dial").classList.toggle("rest-warning", restWarning);
  byId("dial").style.setProperty("--ring-opacity", ringOpacity);
  byId("dial").classList.toggle("rest", phase === "Descanso");
  const primary = byId("start");
  if (preparing) primary.textContent = "Cancelar início";
  else if (running) primary.textContent = "Pausar";
  else if (phase === "Concluído") primary.textContent = "Recomeçar";
  else if (started) primary.textContent = "Continuar";
  else primary.textContent = mode === "interval" ? "Iniciar treino" : "Iniciar";
  byId("skip").disabled = preparing || phase === "Concluído";
  displayedTime = time;
}

function signal() {
  if (!byId("beep").checked || audioContext?.state !== "running") return;
  const oscillator = audioContext.createOscillator();
  const volume = audioContext.createGain();
  const now = audioContext.currentTime;
  oscillator.frequency.value = phase === "Descanso" ? 510 : 820;
  volume.gain.setValueAtTime(0.18, now);
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
  oscillator.connect(volume).connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.25);
}

function advance() {
  if (phase === "Treino" && round === config[2]) {
    phase = "Concluído";
    remaining = 0;
    running = false;
  } else if (phase === "Treino" && config[1] > 0) {
    phase = "Descanso";
    remaining = config[1] * 1000;
  } else {
    round++;
    phase = "Treino";
    remaining = config[0] * 1000;
  }
}

function update(now) {
  let changed = false;
  while (mode === "interval" && running && now - anchor >= remaining) {
    anchor += remaining;
    advance();
    changed = true;
  }
  if (changed) signal();
  render(now);
}

function reset() {
  timerStartVersion++;
  youtubeVisibility?.disconnect();
  if (countdownDeadline) {
    releaseMicrophone();
    cancelWorkoutAudio();
  }
  running = false;
  countdownDeadline = 0;
  started = false;
  round = 1;
  phase = mode === "interval" ? "Treino" : "Cronômetro";
  remaining = mode === "interval" ? config[0] * 1000 : 0;
  inputs.forEach(input => input.disabled = false);
  cameraButtons();
  render();
}

function readConfig(report) {
  const invalid = inputs.find(input => !input.validity.valid);
  if (invalid) {
    if (report) invalid.reportValidity();
    return false;
  }
  config = inputs.map(input => input.valueAsNumber);
  return true;
}

function beginTimer(now) {
  anchor = now;
  running = started = true;
  inputs.forEach(input => input.disabled = true);
  render(now);
}

function finishCountdown() {
  countdownDeadline = 0;
  render();
  if (byId("recordWorkout").checked) {
    startRecording();
    if (!recorder) {
      cancelWorkoutAudio();
      reset();
      byId("preparation").open = true;
      byId("prepareStatus").textContent = status.textContent || "A câmera não está pronta para gravar.";
      return;
    }
  }
  cameraButtons();
  beginTimer(performance.now());
  playWorkoutAudio();
}

byId("start").onclick = async () => {
  if (capturePreparing) return;
  const now = performance.now();
  if (countdownDeadline) {
    reset();
    return;
  }
  if (running) {
    update(now);
    if (running) remaining += (mode === "interval" ? -1 : 1) * (now - anchor);
    running = false;
    render(now);
    return;
  }
  if (mode === "interval" && !readConfig(true)) return;
  if (window.AudioContext && (byId("beep").checked || byId("recordWorkout").checked || musicSource)) {
    audioContext ||= new AudioContext();
    audioContext.resume().catch(() => {});
  }
  if (started && phase !== "Concluído") {
    beginTimer(now);
    return;
  }
  byId("prepareStatus").textContent = "";
  if (phase === "Concluído") reset();
  if (byId("recordWorkout").checked) {
    const attempt = timerStartVersion;
    if (!(await prepareRecording())) {
      byId("preparation").open = true;
      byId("prepareStatus").textContent = status.textContent || "Câmera indisponível.";
      return;
    }
    if (attempt !== timerStartVersion) {
      releaseMicrophone();
      return;
    }
  }
  const song = byId("player").querySelector("audio");
  if (song) {
    queuedWorkoutAudio = {song, wasPlaying: !song.paused};
    song.pause();
  }
  countdownDeadline = performance.now() + 5000;
  byId("preparation").open = false;
  inputs.forEach(input => input.disabled = true);
  cameraButtons();
  render();
};
byId("reset").onclick = reset;
byId("skip").onclick = () => {
  if (countdownDeadline) return;
  update(performance.now());
  if (!readConfig(true) || phase === "Concluído") return;
  started = true;
  advance();
  anchor = performance.now();
  inputs.forEach(input => input.disabled = true);
  signal();
  render();
};
inputs.forEach(input => input.oninput = () => { if (readConfig(false)) reset(); });
for (const name of ["interval", "stopwatch"]) {
  byId(name).onclick = () => {
    if (name === mode) return;
    mode = name;
    byId("interval").setAttribute("aria-pressed", mode === "interval");
    byId("stopwatch").setAttribute("aria-pressed", mode === "stopwatch");
    byId("settings").hidden = byId("skip").hidden = mode === "stopwatch";
    reset();
  };
}
setInterval(() => {
  const now = performance.now();
  if (countdownDeadline) {
    if (now >= countdownDeadline) finishCountdown();
    else render(now);
  } else if (running) update(now);
}, 40);

function releaseCamera() {
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.srcObject = null;
  video.hidden = true;
  training.classList.remove("camera-live");
}

function cameraButtons(busy = cameraBusy) {
  cameraBusy = busy;
  busy ||= capturePreparing || Boolean(countdownDeadline);
  const recording = Boolean(recorder);
  byId("camera").disabled = busy || recording;
  byId("camera").textContent = stream ? "Desligar câmera" : "Ligar câmera";
  byId("flip").disabled = busy || recording || !stream;
  byId("mic").disabled = busy || recording;
  byId("record").disabled = busy || recording;
  for (const id of ["pauseRecording", "restartRecording", "stopRecording"]) {
    byId(id).disabled = busy || !recording || recorder.state === "inactive";
  }
  byId("pauseRecording").textContent = recorder?.state === "paused" ? "Continuar" : "Pausar";
  byId("openRecording").disabled = busy || recording || !(recordedOnAndroid || downloadURL);
  byId("prepareCamera").disabled = byId("camera").disabled;
  byId("prepareCamera").textContent = byId("camera").textContent;
  byId("recordWorkout").disabled = capturePreparing || Boolean(countdownDeadline);
  byId("prepareFlip").disabled = byId("flip").disabled;
  byId("prepareMic").disabled = byId("mic").disabled;
  byId("prepareMic").checked = byId("mic").checked;
}

async function openCamera(direction, exact = false) {
  cameraButtons(true);
  status.textContent = "";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Abra em localhost ou HTTPS para habilitar a câmera.");
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: exact ? {exact: direction} : {ideal: direction},
        width: {ideal: native ? 960 : 1280},
        height: {ideal: native ? 540 : 720},
        ...(native ? {frameRate: {ideal: 24, max: 30}} : {})
      },
      audio: false
    });
    facing = stream.getVideoTracks()[0].getSettings().facingMode || direction;
    video.srcObject = stream;
    video.hidden = false;
    await withTimeout(video.play(), 5000, "A câmera não enviou imagem.");
    training.classList.add("camera-live");
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) status.textContent = "Este navegador permite a prévia, mas não oferece gravação de vídeo neste app.";
  } catch (error) {
    releaseCamera();
    status.textContent = error.name === "NotAllowedError" ? "Autorize a câmera e, se selecionado, o microfone no navegador." :
      ["NotFoundError", "OverconstrainedError"].includes(error.name) ? "A câmera ou o microfone solicitado não está disponível." :
      "Não foi possível abrir a câmera. " + error.message;
  }
  cameraButtons(false);
}

byId("camera").onclick = () => {
  if (stream) {
    releaseCamera();
    cameraButtons();
    status.textContent = "";
  } else {
    return openCamera(facing);
  }
};
byId("prepareCamera").onclick = async () => {
  await byId("camera").onclick();
  byId("prepareStatus").textContent = status.textContent;
};
byId("prepareAudio").onclick = () => byId("audioFile").click();
byId("prepareFlip").onclick = async () => {
  await byId("flip").onclick();
  byId("prepareStatus").textContent = status.textContent;
};
byId("prepareMic").onchange = () => {
  byId("mic").checked = byId("prepareMic").checked;
  byId("mic").onchange();
};
byId("preparePlay").onclick = () => {
  const audio = byId("player").querySelector("audio");
  if (!audio) return;
  if (audio.paused) {
    audioContext?.resume().catch(() => {});
    audio.play().catch(() => { byId("prepareStatus").textContent = "Não foi possível tocar este áudio."; });
  } else audio.pause();
};
byId("prepareMusicForm").onsubmit = event => {
  event.preventDefault();
  const field = byId("link");
  field.value = byId("prepareMusicLink").value;
  field.setCustomValidity("");
  byId("music").requestSubmit();
};
byId("flip").onclick = async () => {
  const previous = facing;
  releaseCamera();
  await openCamera(previous === "user" ? "environment" : "user", true);
  if (!stream) {
    await openCamera(previous);
    if (stream) status.textContent = "A outra câmera não está disponível.";
  }
};
byId("mic").onchange = () => {
  byId("prepareMic").checked = byId("mic").checked;
};

async function withTimeout(promise, milliseconds, message) {
  let timeout;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(message)), milliseconds);
    })]);
  } finally { clearTimeout(timeout); }
}

function releaseMicrophone() {
  microphoneStream?.getTracks().forEach(track => track.stop());
  microphoneStream = undefined;
}

function cameraReady() {
  const track = stream?.getVideoTracks()[0];
  return track?.readyState === "live" && video.videoWidth > 0 && video.readyState >= 2;
}

async function hasFreshFrame() {
  if (!cameraReady()) return false;
  if (!native || !video.requestVideoFrameCallback) return true;
  let frame;
  try {
    await withTimeout(new Promise(resolve => { frame = video.requestVideoFrameCallback(resolve); }),
      1100, "A imagem da câmera ficou parada.");
    return true;
  } catch {
    return false;
  } finally {
    if (frame !== undefined) video.cancelVideoFrameCallback?.(frame);
  }
}

async function prepareRecording() {
  if (cameraBusy || capturePreparing || recorder) {
    status.textContent = "Aguarde a câmera ou termine a gravação atual.";
    return false;
  }
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    status.textContent = "Este Android não disponibilizou o gravador de vídeo no WebView.";
    return false;
  }
  capturePreparing = true;
  cameraButtons();
  status.textContent = "Preparando gravação…";
  try {
    if (!(await hasFreshFrame())) {
      releaseCamera();
      await openCamera(facing);
    }
    if (!cameraReady()) {
      if (!status.textContent) status.textContent = "A câmera não enviou imagem. Toque em Iniciar gravação para tentar de novo.";
      return false;
    }
    releaseMicrophone();
    if (byId("mic").checked) {
      const audio = byId("player").querySelector("audio");
      const wasPlaying = audio && !audio.paused;
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        },
        video: false
      });
      if (!microphoneStream.getAudioTracks().some(track => track.readyState === "live")) {
        throw new Error("O Android não entregou uma faixa do microfone.");
      }
      if (wasPlaying && audio.paused) audio.play().catch(() => {});
    }
    return true;
  } catch (error) {
    releaseMicrophone();
    status.textContent = error.name === "NotAllowedError" ? "Autorize o microfone no Android ou desmarque essa opção." :
      "Não foi possível preparar a gravação. " + error.message;
    return false;
  } finally {
    capturePreparing = false;
    cameraButtons(false);
  }
}

async function beginRecording() {
  if (audioContext) audioContext.resume().catch(() => {});
  if (await prepareRecording()) startRecording();
}

function cancelWorkoutAudio() {
  const pending = queuedWorkoutAudio;
  queuedWorkoutAudio = undefined;
  if (pending?.wasPlaying && pending.song.isConnected) pending.song.play().catch(() => {});
}

function playWorkoutAudio() {
  const currentPlayer = byId("player");
  const song = currentPlayer.querySelector("audio");
  queuedWorkoutAudio = undefined;
  if (song) {
    if (song.seekable?.length || Number.isFinite(song.duration)) {
      try { song.currentTime = 0; } catch {}
    }
    audioContext?.resume().catch(() => {});
    song.play().catch(() => {
      byId("musicStatus").textContent = "Toque em Tocar áudio para liberar a reprodução.";
    });
    return;
  }
  const youtube = currentPlayer.querySelector("iframe.youtube");
  if (!youtube?.dataset.playback || !window.IntersectionObserver) return;
  youtubeVisibility?.disconnect();
  byId("musicStatus").textContent = "O YouTube inicia quando o player estiver visível em Música.";
  youtubeVisibility = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0.5)) return;
    youtubeVisibility.disconnect();
    const source = new URL(youtube.dataset.playback);
    source.searchParams.set("autoplay", "1");
    youtube.src = source.href;
    byId("musicStatus").textContent = "Reprodução solicitada ao YouTube. O som pode demorar a começar.";
  }, {threshold: 0.51, rootMargin: "0px 0px -66px 0px"});
  youtubeVisibility.observe(youtube);
}

function updateRecordingIndicator(now = performance.now()) {
  const state = recorder?.state;
  const active = state === "recording" || state === "paused";
  const paused = state === "paused";
  const value = format(Math.floor((recordedDuration + (state === "recording" ? now - recordingSince : 0)) / 1000));
  for (const prefix of ["trainingRecording", "cameraRecording"]) {
    const badge = byId(prefix);
    badge.hidden = !active;
    badge.classList.toggle("is-paused", paused);
    const label = byId(prefix + "Label");
    const clock = byId(prefix + "Time");
    if (label.textContent !== (paused ? "Pausada" : "Gravando")) label.textContent = paused ? "Pausada" : "Gravando";
    if (clock.textContent !== value) clock.textContent = value;
  }
  const panel = byId("micSignal");
  panel.hidden = !active || !micAnalyser;
  if (panel.hidden || now - lastMeterUpdate < 120) return;
  lastMeterUpdate = now;
  micAnalyser.getByteTimeDomainData(micSamples);
  let peak = 0;
  for (const sample of micSamples) peak = Math.max(peak, Math.abs(sample - 128));
  byId("micLevel").value = Math.min(100, peak * 2);
  if (peak >= 3) heardMicAt = now;
  const hint = byId("micSignalStatus");
  const text = now - heardMicAt < 1500 ? "O microfone está recebendo som." : "Microfone sem sinal detectável.";
  if (hint.textContent !== text) hint.textContent = text;
}

function startRecording() {
  if (recorder) return;
  if (!cameraReady()) {
    releaseMicrophone();
    status.textContent = "Aguarde a imagem da câmera aparecer.";
    return;
  }
  const canvas = document.createElement("canvas");
  const scale = native ? Math.min(1, 854 / Math.max(video.videoWidth, video.videoHeight), 480 / Math.min(video.videoWidth, video.videoHeight)) : 1;
  canvas.width = Math.max(2, Math.floor(video.videoWidth * scale / 2) * 2);
  canvas.height = Math.max(2, Math.floor(video.videoHeight * scale / 2) * 2);
  const frameRate = native ? 20 : 30;
  const context = canvas.getContext("2d", {alpha: false});
  let capture;
  let audioMix;
  let microphone;
  let nativeRecording = false;
  function draw() {
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const radius = Math.min(canvas.width, canvas.height) * 0.108;
    const x = canvas.width - radius * 1.3;
    const y = radius * 1.3;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.strokeStyle = "#111512";
    context.lineWidth = Math.max(4, radius * 0.12);
    context.stroke();
    context.strokeStyle = phase === "Descanso" ? "#69e4ee" : "#c8fc59";
    context.lineWidth = Math.max(2, radius * (restWarning ? 0.11 : 0.065));
    context.globalAlpha = ringOpacity;
    context.stroke();
    context.globalAlpha = 1;
    context.font = "bold " + Math.round(radius * 0.48) + "px sans-serif";
    context.textBaseline = "middle";
    context.textAlign = "center";
    context.strokeStyle = "#111512";
    context.lineWidth = Math.max(2, radius * 0.05);
    context.strokeText(displayedTime, x, y, radius * 1.68);
    context.fillStyle = "#fff";
    context.fillText(displayedTime, x, y, radius * 1.68);
  }
  function cleanup() {
    clearInterval(recordingFrame);
    capture?.getVideoTracks().forEach(track => track.stop());
    if (audioMix) {
      try { musicBus.disconnect(audioMix); } catch {}
      audioMix.stream.getTracks().forEach(track => track.stop());
    }
    try { microphone?.disconnect(); } catch {}
    releaseMicrophone();
    micAnalyser = micSamples = undefined;
    recorder = undefined;
    updateRecordingIndicator();
    recordingHasMusicTrack = false;
    updateMusicHint?.();
    cameraButtons(false);
  }
  try {
    draw();
    capture = canvas.captureStream(frameRate);
    const micTracks = microphoneStream?.getAudioTracks() || [];
    if (window.AudioContext && micTracks.length) {
      try {
        audioContext ||= new AudioContext();
        audioContext.resume().catch(() => {});
        microphone = audioContext.createMediaStreamSource(microphoneStream);
        micAnalyser = audioContext.createAnalyser();
        micAnalyser.fftSize = 256;
        micSamples = new Uint8Array(micAnalyser.fftSize);
        microphone.connect(micAnalyser);
        heardMicAt = -Infinity;
      } catch { micAnalyser = micSamples = undefined; }
    }
    if (window.AudioContext && musicSource) {
      setupMusicBus();
      audioContext.resume().catch(() => {});
      audioMix = audioContext.createMediaStreamDestination();
      musicBus.connect(audioMix);
      if (micTracks.length) {
        microphone ||= audioContext.createMediaStreamSource(microphoneStream);
        microphone.connect(audioMix);
      }
      audioMix.stream.getAudioTracks().forEach(track => capture.addTrack(track));
    } else {
      micTracks.forEach(track => capture.addTrack(track));
    }
    const options = native ? {videoBitsPerSecond: 1000000, audioBitsPerSecond: 96000} : {};
    let session;
    let selectedType = "";
    let lastError;
    for (const type of ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4", ""]) {
      if (type && typeof MediaRecorder.isTypeSupported === "function" && !MediaRecorder.isTypeSupported(type)) continue;
      try {
        session = new MediaRecorder(capture, type ? {...options, mimeType: type} : options);
        selectedType = type;
        break;
      } catch (error) { lastError = error; }
    }
    if (!session) throw lastError || new Error("Formato de vídeo indisponível.");
    const mimeType = session.mimeType || selectedType || "video/webm";
    if (native) {
      nativeRecording = native.begin(nativeToken, mimeType.includes("mp4"));
      if (!nativeRecording) throw new Error("Não foi possível criar o arquivo na galeria.");
    }

    const chunks = [];
    let writer = Promise.resolve();
    let failed = false;
    let hasData = false;
    let queuedBytes = 0;
    session.ondataavailable = event => {
      const chunk = event.data;
      if (!chunk.size || failed || restartTake) return;
      hasData = true;
      if (!native) {
        chunks.push(chunk);
        return;
      }
      queuedBytes += chunk.size;
      if (queuedBytes > 12 * 1024 * 1024) {
        failed = true;
        status.textContent = "O armazenamento não acompanhou a gravação.";
        if (session.state !== "inactive") session.stop();
        return;
      }
      writer = writer.then(async () => {
        if (failed || restartTake) return;
        for (let offset = 0; offset < chunk.size; offset += 49152) {
          const bytes = new Uint8Array(await chunk.slice(offset, offset + 49152).arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          if (!native.append(nativeToken, btoa(binary))) throw new Error();
        }
      }).catch(() => {
        failed = true;
        if (session.state !== "inactive") session.stop();
      }).finally(() => { queuedBytes -= chunk.size; });
    };
    let finalized = false;
    session.onerror = () => {
      failed = true;
      status.textContent = "A gravação foi interrompida.";
      if (session.state !== "inactive") session.stop();
      setTimeout(() => session.onstop(), 1200);
    };
    session.onstop = async () => {
      if (finalized) return;
      finalized = true;
      cleanup();
      if (native) {
        cameraButtons(true);
        status.textContent = "Finalizando gravação…";
        try {
          await writer;
          if (restartTake || failed || !hasData || !native.finish(nativeToken)) {
            native.abort(nativeToken);
            if (!restartTake) status.textContent = "Não foi possível salvar o vídeo. Confira o espaço disponível no celular.";
          } else {
            recordedOnAndroid = true;
            status.textContent = "Vídeo salvo em Minhas gravações.";
            if (byId("recordings").open) refreshRecordings();
          }
        } catch {
          native.abort(nativeToken);
          status.textContent = "Não foi possível salvar a gravação.";
        } finally {
          cameraButtons(false);
        }
      }
      if (restartTake) {
        restartTake = false;
        await beginRecording();
        return;
      }
      if (native) return;
      if (failed || !hasData) {
        status.textContent = "Não foi possível salvar a gravação.";
        return;
      }
      const playback = byId("recordingPlayback");
      if (downloadURL) {
        playback.pause();
        playback.removeAttribute("src");
        playback.load();
        playback.hidden = true;
        URL.revokeObjectURL(downloadURL);
      }
      downloadURL = URL.createObjectURL(new Blob(chunks, {type: mimeType}));
      const download = byId("download");
      download.href = downloadURL;
      download.download = "pulso-treino." + (mimeType.includes("mp4") ? "mp4" : "webm");
      download.hidden = false;
      status.textContent = "Gravação pronta para abrir ou baixar.";
      cameraButtons();
      if (byId("recordings").open) refreshRecordings();
    };
    session.start(1000);
    recorder = session;
    recordingSince = performance.now();
    recordedDuration = 0;
    lastMeterUpdate = 0;
    recordingHasMusicTrack = Boolean(audioMix);
    updateMusicHint?.();
    updateRecordingIndicator();
    recordingFrame = setInterval(() => {
      updateRecordingIndicator();
      if (session.state === "recording") draw();
    }, 1000 / frameRate);
    cameraButtons();
    status.textContent = "Gravando. Mantenha esta aba visível.";
  } catch (error) {
    if (nativeRecording) native.abort(nativeToken);
    cleanup();
    status.textContent = "Não foi possível iniciar a gravação. " + error.message;
  }
}

byId("record").onclick = beginRecording;
byId("pauseRecording").onclick = () => {
  if (recorder?.state === "recording") {
    recordedDuration += performance.now() - recordingSince;
    recorder.pause();
    updateRecordingIndicator();
    status.textContent = "Gravação pausada.";
  } else if (recorder?.state === "paused") {
    recordingSince = performance.now();
    recorder.resume();
    updateRecordingIndicator();
    status.textContent = "Gravando.";
  }
  cameraButtons();
};
byId("restartRecording").onclick = () => stopRecording(true);
byId("stopRecording").onclick = () => stopRecording(false);
byId("openRecording").onclick = () => {
  if (native) {
    if (!native.openRecording(nativeToken)) {
      recordedOnAndroid = native.hasRecording(nativeToken);
      cameraButtons();
      status.textContent = "Não foi possível abrir o vídeo. Confira a pasta Pulso na galeria.";
    }
    return;
  }
  if (!downloadURL) return;
  const playback = byId("recordingPlayback");
  if (playback.src !== downloadURL) playback.src = downloadURL;
  playback.hidden = false;
  playback.play().catch(() => {});
};

function refreshRecordings() {
  const list = byId("recordingsList");
  const message = byId("recordingsStatus");
  list.replaceChildren();
  message.textContent = "";
  if (!native) {
    if (!downloadURL) message.textContent = "Nenhuma gravação nesta aba.";
    else {
      const row = document.createElement("li");
      const play = document.createElement("button");
      play.textContent = "Última gravação desta aba";
      play.onclick = () => byId("openRecording").onclick();
      row.append(play);
      list.append(row);
    }
    return;
  }
  try {
    const items = JSON.parse(native.recordings(nativeToken));
    if (!items.length) message.textContent = "Nenhuma gravação salva na pasta Pulso.";
    const dateFormat = new Intl.DateTimeFormat("pt-BR", {dateStyle: "short", timeStyle: "short"});
    for (const item of items) {
      const row = document.createElement("li");
      const play = document.createElement("button");
      const date = document.createElement("span");
      play.textContent = item.name;
      if (item.date) date.textContent = dateFormat.format(item.date * 1000);
      play.append(date);
      play.onclick = () => {
        if (recorder || cameraBusy) {
          message.textContent = "Termine a gravação atual antes de abrir um vídeo.";
        } else if (!native.openSavedRecording(nativeToken, item.id)) {
          message.textContent = "Não foi possível abrir este vídeo. Confira a pasta Pulso na galeria.";
        }
      };
      row.append(play);
      list.append(row);
    }
  } catch {
    message.textContent = "Não foi possível ler a pasta de gravações.";
  }
}

byId("recordings").ontoggle = () => { if (byId("recordings").open) refreshRecordings(); };

function stopRecording(restart) {
  if (!recorder || recorder.state === "inactive") return;
  restartTake = restart;
  youtubeVisibility?.disconnect();
  const ending = recorder;
  ending.stop();
  cameraButtons(true);
  setTimeout(() => { if (recorder === ending) ending.onstop(); }, 4000);
}

function setupMusicBus() {
  audioContext ||= new AudioContext();
  if (!musicBus) {
    musicBus = audioContext.createGain();
    musicBus.connect(audioContext.destination);
  }
}

function showRecordingMusic(message, offerFile = false) {
  byId("recordMusicStatus").textContent = message;
  byId("prepareMusicStatus").textContent = message;
  byId("recordMusicChoose").hidden = !offerFile;
}

function syncPreparePlayer(audio) {
  const button = byId("preparePlay");
  const update = () => {
    if (byId("player").querySelector("audio") !== audio) return;
    button.disabled = Boolean(audio.error);
    button.textContent = audio.paused ? "Tocar áudio" : "Pausar áudio";
  };
  for (const name of ["play", "pause", "ended", "error"]) audio.addEventListener(name, update);
  update();
}

function addAudio(url, remote = false) {
  const audio = document.createElement("audio");
  audio.controls = true;
  const canMix = Boolean(window.AudioContext);
  if (remote && canMix) audio.crossOrigin = "anonymous";
  audio.src = url;
  byId("player").append(audio);
  syncPreparePlayer(audio);
  if (canMix) {
    setupMusicBus();
    musicSource = audioContext.createMediaElementSource(audio);
    musicSource.connect(musicBus);
    const update = () => {
      if (!audio.isConnected || audio !== byId("player").querySelector("audio")) return;
      const playing = !audio.paused && !audio.ended && !audio.muted && audio.volume > 0 &&
        audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && audioContext.state === "running";
      if (recorder && !recordingHasMusicTrack) {
        showRecordingMusic("Esta gravação começou sem faixa de música. Recomece a tomada para incluir o áudio.");
      } else {
        showRecordingMusic(playing ? "Música incluída na gravação." : "Dê play no áudio para incluir a música na gravação.");
      }
    };
    updateMusicHint = update;
    for (const event of ["playing", "pause", "ended", "volumechange"]) audio.addEventListener(event, update);
    audio.addEventListener("waiting", () => {
      if (audio.isConnected) showRecordingMusic("Aguardando o áudio carregar para incluir na gravação.");
    });
    audio.addEventListener("play", () => audioContext.resume().then(update).catch(update));
    update();
  } else {
    showRecordingMusic("Este navegador não consegue incluir o áudio do player na gravação.", true);
  }
  audio.onerror = () => {
    if (!audio.isConnected) return;
    if (remote && canMix) {
      musicSource.disconnect();
      musicSource = undefined;
      updateMusicHint = undefined;
      const fallback = document.createElement("audio");
      fallback.controls = true;
      fallback.src = url;
      fallback.onerror = () => { byId("musicStatus").textContent = "O arquivo de áudio não pôde ser reproduzido."; };
      audio.replaceWith(fallback);
      syncPreparePlayer(fallback);
      showRecordingMusic("Este servidor não autorizou a captura do áudio. Baixe o arquivo ou escolha um áudio do aparelho.", true);
      byId("musicStatus").textContent = "Este link pode tocar, mas o servidor pode impedir a inclusão do áudio na gravação.";
      return;
    }
    byId("musicStatus").textContent = "O arquivo de áudio não pôde ser reproduzido.";
    showRecordingMusic("O áudio selecionado não pôde ser reproduzido.", true);
  };
  return audio;
}

function clearPlayer() {
  playerVersion++;
  youtubeVisibility?.disconnect();
  byId("prepareStatus").textContent = "";
  setDownloadSource();
  showRecordingMusic("Sem música selecionada para a gravação.");
  byId("player").querySelector("audio")?.pause();
  musicSource?.disconnect();
  musicSource = undefined;
  updateMusicHint = undefined;
  byId("player").replaceChildren();
  byId("preparePlay").disabled = true;
  byId("preparePlay").textContent = "Tocar áudio";
  byId("musicStatus").textContent = "";
  if (musicURL) URL.revokeObjectURL(musicURL);
  musicURL = undefined;
}

function setDownloadSource(url, hint = "Adicione um link direto para um arquivo MP3, M4A, WAV ou outro formato de áudio.") {
  downloadableAudio = url;
  byId("audioDownloadHint").textContent = url ? "" : hint;
  downloadButtons.forEach(button => button.disabled = !url);
}

downloadButtons.forEach((button, index) => {
  button.onclick = () => {
    if (downloadableAudio) downloadAudio(downloadableAudio, index > 0);
  };
});

async function downloadAudio(url, useInRecording) {
  const message = byId("musicStatus");
  const version = playerVersion;
  downloadButtons.forEach(button => button.disabled = true);
  message.textContent = "Baixando áudio…";
  byId("prepareStatus").textContent = "Baixando áudio…";
  try {
    if (native) {
      const id = native.downloadAudio(nativeToken, url.href);
      if (!id) throw new Error("Não foi possível iniciar o download. Confira o link ou aguarde outro download terminar.");
      let state = "pending";
      for (let attempt = 0; attempt < 180 && state === "pending"; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (version !== playerVersion) return;
        state = native.audioDownloadState(nativeToken, id);
      }
      if (state !== "ready") throw new Error(state.startsWith("error:") ? state.slice(6) : "O download demorou mais que o esperado.");
      if (!useInRecording) {
        message.textContent = "Áudio salvo em Downloads/Pulso.";
        byId("prepareStatus").textContent = message.textContent;
        return;
      }
      clearPlayer();
      const audio = addAudio("/downloaded-audio/" + encodeURIComponent(id));
      message.textContent = "Áudio salvo em Downloads/Pulso e carregado para a gravação.";
      byId("prepareStatus").textContent = message.textContent;
      audio.play().catch(() => {});
      return;
    }
    const response = await fetch(url.href, {credentials: "omit"});
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    if (!blob.size || /^(text\/html|application\/(json|xml))\b/i.test(blob.type)) throw new Error();
    if (version !== playerVersion) return;
    const downloadedURL = URL.createObjectURL(blob);
    if (!native) {
      const link = document.createElement("a");
      link.href = downloadedURL;
      link.download = url.pathname.split("/").pop();
      link.click();
    }
    if (!useInRecording) {
      setTimeout(() => URL.revokeObjectURL(downloadedURL), 60000);
      message.textContent = "Download do áudio iniciado. Abra o arquivo salvo quando quiser gravar.";
      byId("prepareStatus").textContent = message.textContent;
      return;
    }
    clearPlayer();
    musicURL = downloadedURL;
    const audio = addAudio(musicURL);
    message.textContent = "Áudio baixado e carregado no player. Dê play se a reprodução não começar.";
    byId("prepareStatus").textContent = message.textContent;
    audio.play().catch(() => {});
  } catch (error) {
    if (version === playerVersion) {
      message.textContent = (native && error.message) || "Não foi possível baixar. Use um link direto ou escolha um arquivo do aparelho.";
      byId("prepareStatus").textContent = message.textContent;
    }
  } finally {
    if (version === playerVersion) downloadButtons.forEach(button => button.disabled = !downloadableAudio);
  }
}

byId("music").onsubmit = event => {
  event.preventDefault();
  const input = byId("link");
  const url = new URL(input.value);
  byId("prepareMusicLink").value = input.value;
  if (!["https:", "http:"].includes(url.protocol)) {
    input.setCustomValidity("Use um link que comece com https:// ou http://.");
    input.reportValidity();
    return;
  }
  clearPlayer();
  const player = byId("player");
  const host = url.hostname.replace(/^(www|m)\./, "");
  let source;
  let youtube = false;
  if (["youtube.com", "youtu.be", "music.youtube.com"].includes(host)) {
    const id = host === "youtu.be" ? url.pathname.split("/")[1] :
      url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
    const list = url.searchParams.get("list");
    const start = /^(\d+)s?$/.exec(url.searchParams.get("t") || url.searchParams.get("start") || "")?.[1];
    if (/^[\w-]{11}$/.test(id || "")) {
      source = "https://www.youtube-nocookie.com/embed/" + id;
    } else if (/^[\w-]+$/.test(list || "")) {
      source = "https://www.youtube-nocookie.com/embed/videoseries?list=" + list;
    }
    if (source && start) source += (source.includes("?") ? "&" : "?") + "start=" + start;
    youtube = Boolean(source);
  }
  if (host === "open.spotify.com") {
    const match = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|playlist|album|episode|show)\/([a-zA-Z0-9]+)\/?$/);
    if (match) source = "https://open.spotify.com/embed/" + match[1] + "/" + match[2];
  }
  if (source) {
    const frame = document.createElement("iframe");
    frame.src = source;
    frame.title = youtube ? "YouTube" : "Spotify";
    if (!youtube) frame.height = 152;
    if (youtube) {
      frame.className = "youtube";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.src += (source.includes("?") ? "&" : "?") + "playsinline=1";
      frame.dataset.playback = frame.src;

    }
    frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    player.append(frame);
    showRecordingMusic("Esta faixa toca durante o treino, mas não entra diretamente no vídeo.", true);
    setDownloadSource(undefined, "Este link de " + frame.title + " é de um player. Para baixar e incluir o áudio sem microfone, cole um link direto de MP3, M4A ou WAV.");
    byId("musicStatus").textContent = "O áudio deste player não é incluído diretamente na gravação. Use um arquivo de áudio para gravar a música.";
  } else if (/\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(url.pathname) && (!native || url.protocol === "https:")) {
    addAudio(url.href, true);
    setDownloadSource(url);
  }
  if (!player.childElementCount) {
    byId("musicStatus").textContent = "Este link abre na plataforma de origem.";
    showRecordingMusic("A reprodução fora do Pulso não entra diretamente no vídeo.", true);
    setDownloadSource(undefined, "Este link abre uma página. Para baixar no Pulso, use o link direto de um arquivo de áudio.");
  }
  const link = document.createElement("a");
  link.className = "file";
  link.href = url.href;
  if (!native) link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Abrir na plataforma";
  player.append(link);
};
byId("link").oninput = event => event.target.setCustomValidity("");
byId("recordMusicChoose").onclick = () => byId("audioFile").click();
byId("audioFile").onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  clearPlayer();
  musicURL = URL.createObjectURL(file);
  addAudio(musicURL).play().catch(() => {});
};
byId("background").onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  if (backgroundURL) URL.revokeObjectURL(backgroundURL);
  backgroundURL = URL.createObjectURL(file);
  document.body.style.setProperty("--photo", "url(" + backgroundURL + ")");
};
reset();
cameraButtons();











