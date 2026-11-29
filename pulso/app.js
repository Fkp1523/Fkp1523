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
let anchor = 0;
let audioContext;
let displayedTime = "";
let ringOpacity = 1;
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let musicBus;
let musicSource;
let playerVersion = 0;
let downloadableAudio;
const downloadButtons = ["downloadAudioOnly", "downloadAudioForRecording"].map(byId);
let stream;
let recorder;
let restartTake = false;
let facing = "user";
let recordingFrame = 0;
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
  const finalRest = running && phase === "Descanso" && value > 0 && value <= 5000;
  ringOpacity = finalRest && !reducedMotion?.matches ? 0.64 + 0.36 * Math.cos(value / 1000 * 2 * Math.PI) : 1;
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
      reset();
      byId("preparation").open = true;
      byId("prepareStatus").textContent = status.textContent || "A câmera não está pronta para gravar.";
      return;
    }
  }
  cameraButtons();
  beginTimer(performance.now());
}

byId("start").onclick = () => {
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
  if (byId("beep").checked && window.AudioContext) {
    audioContext ||= new AudioContext();
    audioContext.resume().catch(() => {});
  }
  if (started && phase !== "Concluído") {
    beginTimer(now);
    return;
  }
  byId("prepareStatus").textContent = "";
  if (byId("recordWorkout").checked && (cameraBusy || byId("record").disabled || !video.videoWidth)) {
    byId("preparation").open = true;
    byId("prepareStatus").textContent = recorder ? "Termine a gravação atual antes de iniciar outra." :
      "Ligue a câmera e aguarde a imagem aparecer para gravar este treino.";
    return;
  }
  if (phase === "Concluído") reset();
  countdownDeadline = now + 5000;
  byId("preparation").open = false;
  inputs.forEach(input => input.disabled = true);
  cameraButtons();
  render(now);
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
  busy ||= Boolean(countdownDeadline);
  const recording = Boolean(recorder);
  byId("camera").disabled = busy || recording;
  byId("camera").textContent = stream ? "Desligar câmera" : "Ligar câmera";
  byId("flip").disabled = busy || recording || !stream;
  byId("mic").disabled = busy || recording;
  byId("record").disabled = busy || recording || !stream || !window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream;
  for (const id of ["pauseRecording", "restartRecording", "stopRecording"]) {
    byId(id).disabled = busy || !recording || recorder.state === "inactive";
  }
  byId("pauseRecording").textContent = recorder?.state === "paused" ? "Continuar" : "Pausar";
  byId("openRecording").disabled = busy || recording || !(recordedOnAndroid || downloadURL);
  byId("prepareCamera").disabled = byId("camera").disabled;
  byId("prepareCamera").textContent = byId("camera").textContent;
  byId("recordWorkout").disabled = Boolean(countdownDeadline);
}

async function openCamera(direction, exact = false) {
  cameraButtons(true);
  status.textContent = "";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Abra em localhost ou HTTPS para habilitar a câmera.");
    stream = await navigator.mediaDevices.getUserMedia({
      video: {facingMode: exact ? {exact: direction} : {ideal: direction}, width: {ideal: 1280}, height: {ideal: 720}},
      audio: byId("mic").checked
    });
    facing = stream.getVideoTracks()[0].getSettings().facingMode || direction;
    video.srcObject = stream;
    await video.play();
    video.hidden = false;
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
  if (!stream) return;
  releaseCamera();
  openCamera(facing);
};

function startRecording() {
  if (recorder || !stream) return;
  if (!video.videoWidth) {
    status.textContent = "Aguarde a imagem da câmera aparecer.";
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d", {alpha: false});
  let capture;
  let audioMix;
  let microphone;
  function draw() {
    update(performance.now());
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
    context.lineWidth = Math.max(2, radius * 0.065);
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
      musicBus.disconnect(audioMix);
      microphone?.disconnect();
      audioMix.stream.getTracks().forEach(track => track.stop());
    }
    recorder = undefined;
    cameraButtons(false);
  }
  try {
    draw();
    capture = canvas.captureStream(30);
    const micTracks = stream.getAudioTracks();
    if (window.AudioContext) {
      setupMusicBus();
      audioContext.resume().catch(() => {});
      audioMix = audioContext.createMediaStreamDestination();
      musicBus.connect(audioMix);
      if (micTracks.length) {
        microphone = audioContext.createMediaStreamSource(new MediaStream(micTracks));
        microphone.connect(audioMix);
      }
      audioMix.stream.getAudioTracks().forEach(track => capture.addTrack(track));
    } else {
      micTracks.forEach(track => capture.addTrack(track));
    }
    const type = ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find(candidate => MediaRecorder.isTypeSupported(candidate));
    const session = new MediaRecorder(capture, type ? {mimeType: type} : undefined);
    const chunks = [];
    let failed = false;
    session.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    session.onerror = () => { failed = true; status.textContent = "A gravação foi interrompida."; };
    session.onstop = async () => {
      cleanup();
      if (restartTake) {
        restartTake = false;
        startRecording();
        return;
      }
      if (failed || !chunks.length) {
        status.textContent = "Não foi possível salvar a gravação.";
        return;
      }
      const mimeType = session.mimeType || chunks[0].type || "video/webm";
      if (native) {
        cameraButtons(true);
        status.textContent = "Salvando gravação…";
        try {
          if (!native.begin(nativeToken, mimeType.includes("mp4"))) throw new Error();
          const blob = new Blob(chunks);
          for (let offset = 0; offset < blob.size; offset += 196608) {
            const bytes = new Uint8Array(await blob.slice(offset, offset + 196608).arrayBuffer());
            let binary = "";
            for (const byte of bytes) binary += String.fromCharCode(byte);
            if (!native.append(nativeToken, btoa(binary))) throw new Error();
          }
          if (!native.finish(nativeToken)) throw new Error();
          recordedOnAndroid = true;
          status.textContent = "Vídeo salvo na galeria, na pasta Pulso.";
        } catch {
          native.abort(nativeToken);
          status.textContent = "Não foi possível salvar o vídeo na galeria.";
        } finally {
          cameraButtons(false);
        }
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
    };
    session.start(1000);
    recorder = session;
    recordingFrame = setInterval(draw, 1000 / 30);
    cameraButtons();
    status.textContent = "Gravando. Mantenha esta aba visível.";
  } catch (error) {
    cleanup();
    status.textContent = "Não foi possível iniciar a gravação. " + error.message;
  }
}

byId("record").onclick = startRecording;
byId("pauseRecording").onclick = () => {
  if (recorder?.state === "recording") {
    recorder.pause();
    status.textContent = "Gravação pausada.";
  } else if (recorder?.state === "paused") {
    recorder.resume();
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

function stopRecording(restart) {
  if (!recorder || recorder.state === "inactive") return;
  restartTake = restart;
  recorder.stop();
  cameraButtons(true);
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

function addAudio(url, remote = false) {
  const audio = document.createElement("audio");
  audio.controls = true;
  const canMix = Boolean(window.AudioContext);
  if (remote && canMix) audio.crossOrigin = "anonymous";
  audio.src = url;
  byId("player").append(audio);
  if (canMix) {
    setupMusicBus();
    musicSource = audioContext.createMediaElementSource(audio);
    musicSource.connect(musicBus);
    const update = () => {
      if (!audio.isConnected || audio !== byId("player").querySelector("audio")) return;
      const playing = !audio.paused && !audio.ended && !audio.muted && audio.volume > 0 &&
        audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && audioContext.state === "running";
      showRecordingMusic(playing ? "Música incluída na gravação." : "Dê play no áudio para incluir a música na gravação.");
    };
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
      const fallback = document.createElement("audio");
      fallback.controls = true;
      fallback.src = url;
      fallback.onerror = () => { byId("musicStatus").textContent = "O arquivo de áudio não pôde ser reproduzido."; };
      audio.replaceWith(fallback);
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
  setDownloadSource();
  showRecordingMusic("Sem música selecionada para a gravação.");
  byId("player").querySelector("audio")?.pause();
  musicSource?.disconnect();
  musicSource = undefined;
  byId("player").replaceChildren();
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
    if (downloadableAudio) downloadAudio(downloadableAudio, index === 1);
  };
});

async function downloadAudio(url, useInRecording) {
  const message = byId("musicStatus");
  const version = playerVersion;
  downloadButtons.forEach(button => button.disabled = true);
  message.textContent = "Baixando áudio…";
  try {
    let response;
    if (native) {
      const id = native.downloadAudio(nativeToken, url.href);
      if (!id) throw new Error();
      let state = "pending";
      for (let attempt = 0; attempt < 180 && state === "pending"; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (version !== playerVersion) return;
        state = native.audioDownloadState(nativeToken, id);
      }
      if (state !== "ready") throw new Error();
      if (!useInRecording) {
        message.textContent = "Áudio salvo em Downloads. Abra-o em Escolher áudio do aparelho quando quiser gravar.";
        return;
      }
      response = await fetch("/downloaded-audio/" + id);
    } else {
      response = await fetch(url.href, {credentials: "omit"});
    }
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
      return;
    }
    clearPlayer();
    musicURL = downloadedURL;
    const audio = addAudio(musicURL);
    message.textContent = "Áudio baixado e carregado no player. Dê play se a reprodução não começar.";
    audio.play().catch(() => {});
  } catch {
    if (version === playerVersion) message.textContent = "Não foi possível baixar. Verifique se o link permite download direto ou escolha um arquivo do aparelho.";
  } finally {
    if (version === playerVersion) downloadButtons.forEach(button => button.disabled = !downloadableAudio);
  }
}

byId("music").onsubmit = event => {
  event.preventDefault();
  const input = byId("link");
  const url = new URL(input.value);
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
    if (/^[\w-]{11}$/.test(id || "")) {
      source = "https://www.youtube-nocookie.com/embed/" + id;
    } else if (/^[\w-]+$/.test(list || "")) {
      source = "https://www.youtube-nocookie.com/embed/videoseries?list=" + list;
    }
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

    }
    frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    player.append(frame);
    showRecordingMusic("Esta faixa toca durante o treino, mas não entra diretamente no vídeo.", true);
    setDownloadSource(undefined, frame.title + " permite tocar este link no player, mas não fornece um arquivo de áudio para baixar.");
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




