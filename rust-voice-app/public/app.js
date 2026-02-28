"use strict";

// --- AudioCapture ---
class AudioCapture {
    constructor() {
        this.mediaStream = null;
        this.recorder = null;
        this.analyser = null;
        this.audioContext = null;
        this.chunkIndex = 0;
        this.onChunk = null;
    }

    static isSupported() {
        return typeof MediaRecorder !== "undefined" &&
            typeof navigator.mediaDevices?.getUserMedia === "function";
    }

    static getSupportedMimeType() {
        const types = [
            "audio/webm;codecs=opus",
            "audio/webm",
            "audio/mp4",
        ];
        for (const t of types) {
            if (MediaRecorder.isTypeSupported(t)) return t;
        }
        return null;
    }

    async start() {
        this.chunkIndex = 0;

        this.mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, sampleRate: 16000 },
        });

        const mimeType = AudioCapture.getSupportedMimeType();
        if (!mimeType) {
            throw new Error("No supported audio MIME type found");
        }

        this.recorder = new MediaRecorder(this.mediaStream, { mimeType });

        // Audio level analysis
        this.audioContext = new AudioContext();
        const source = this.audioContext.createMediaStreamSource(this.mediaStream);
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        source.connect(this.analyser);

        this.recorder.ondataavailable = (event) => {
            if (event.data.size > 0 && this.onChunk) {
                this.onChunk(event.data, this.chunkIndex++);
            }
        };

        this.recorder.start(4000); // 4-second chunks
    }

    stop() {
        if (this.recorder && this.recorder.state !== "inactive") {
            this.recorder.stop();
        }
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((t) => t.stop());
            this.mediaStream = null;
        }
        if (this.audioContext) {
            this.audioContext.close().catch(() => {});
            this.audioContext = null;
            this.analyser = null;
        }
    }

    getAudioLevel() {
        if (!this.analyser) return 0;
        const data = new Uint8Array(this.analyser.frequencyBinCount);
        this.analyser.getByteFrequencyData(data);
        const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
        return Math.min(avg / 128, 1);
    }
}

// --- TranscriptionClient ---
class TranscriptionClient {
    constructor() {
        this.queue = [];
        this.processing = false;
        this.lastWords = [];
        this.stats = { sent: 0, done: 0, totalLatency: 0 };
        this.onResult = null;
        this.onError = null;
    }

    enqueue(blob, index) {
        this.queue.push({ blob, index });
        this.stats.sent++;
        if (!this.processing) {
            this.processNext();
        }
    }

    async processNext() {
        if (this.queue.length === 0) {
            this.processing = false;
            return;
        }

        // Overflow protection: drop old chunks if queue too long
        while (this.queue.length > 5) {
            this.queue.shift();
        }

        this.processing = true;
        const { blob, index } = this.queue.shift();
        const lang = document.getElementById("select-lang")?.value || "";

        const headers = {
            "Content-Type": "application/octet-stream",
            "X-Chunk-Index": index.toString(),
        };
        if (lang) {
            headers["X-Source-Language"] = lang;
        }

        const startTime = performance.now();

        try {
            const resp = await fetch("/api/transcribe", {
                method: "POST",
                headers,
                body: blob,
            });

            const data = await resp.json();

            if (!resp.ok || !data.success) {
                const msg = data.error || `HTTP ${resp.status}`;
                if (this.onError) this.onError(msg, index);
            } else {
                const text = this.deduplicateOverlap(data.text, data.words);
                if (text.trim() && this.onResult) {
                    this.onResult(text, index);
                }

                const latency = performance.now() - startTime;
                this.stats.done++;
                this.stats.totalLatency += latency;
            }
        } catch (err) {
            if (this.onError) {
                this.onError(err.message || "Network error", index);
            }
        }

        this.processNext();
    }

    deduplicateOverlap(newText, newWords) {
        if (!newText) return "";

        // Use word-level dedup if words array available
        if (newWords && newWords.length > 0 && this.lastWords.length > 0) {
            const headWords = newWords.slice(0, 3).map((w) => w.word.trim());
            const overlapLen = this.findOverlap(this.lastWords, headWords);

            if (overlapLen > 0) {
                const trimmedWords = newWords.slice(overlapLen);
                newText = trimmedWords.map((w) => w.word).join("");
            }

            this.lastWords = newWords.slice(-3).map((w) => w.word.trim());
        } else {
            // Fallback: simple string-level dedup
            this.lastWords = [];
        }

        return newText;
    }

    findOverlap(lastWords, headWords) {
        const maxCheck = Math.min(lastWords.length, headWords.length);
        for (let len = maxCheck; len > 0; len--) {
            const tail = lastWords.slice(-len);
            const head = headWords.slice(0, len);
            if (tail.every((w, i) => w === head[i])) {
                return len;
            }
        }
        return 0;
    }

    get avgLatency() {
        if (this.stats.done === 0) return 0;
        return this.stats.totalLatency / this.stats.done;
    }

    reset() {
        this.queue = [];
        this.processing = false;
        this.lastWords = [];
        this.stats = { sent: 0, done: 0, totalLatency: 0 };
    }
}

// --- UIController ---
class UIController {
    constructor() {
        this.state = "idle";
        this.capture = new AudioCapture();
        this.client = new TranscriptionClient();
        this.levelAnimationId = null;
    }

    init() {
        // Check browser support
        if (!AudioCapture.isSupported()) {
            this.showError("This browser does not support audio recording (MediaRecorder API required).");
            document.getElementById("btn-start").disabled = true;
            return;
        }

        if (!AudioCapture.getSupportedMimeType()) {
            this.showError("No supported audio format found. Please use a modern browser.");
            document.getElementById("btn-start").disabled = true;
            return;
        }

        // Bind events
        document.getElementById("btn-start").addEventListener("click", () => this.onStartClick());
        document.getElementById("btn-stop").addEventListener("click", () => this.onStopClick());
        document.getElementById("btn-clear").addEventListener("click", () => this.onClearClick());

        // Wire callbacks
        this.capture.onChunk = (blob, index) => {
            this.client.enqueue(blob, index);
            this.updateStats();
        };

        this.client.onResult = (text, _index) => {
            this.appendTranscript(text);
            this.updateStats();
        };

        this.client.onError = (msg, _index) => {
            this.showError(msg);
            this.updateStats();
        };
    }

    async onStartClick() {
        this.state = "requesting_mic";
        this.updateButtonStates();
        this.hideError();

        try {
            await this.capture.start();
            this.state = "recording";
            this.updateButtonStates();
            document.getElementById("status-indicator").classList.add("recording");
            document.getElementById("status-text").textContent = "Recording...";
            this.startLevelMeter();
        } catch (err) {
            this.state = "error";
            this.updateButtonStates();
            if (err.name === "NotAllowedError") {
                this.showError("Microphone access denied. Please allow microphone access and try again.");
            } else {
                this.showError(err.message || "Failed to start recording");
            }
        }
    }

    onStopClick() {
        this.state = "stopping";
        this.updateButtonStates();

        this.capture.stop();
        this.stopLevelMeter();

        document.getElementById("status-indicator").classList.remove("recording");
        document.getElementById("status-text").textContent = "Stopped";

        // Wait for remaining chunks to process
        const checkDone = () => {
            if (!this.client.processing) {
                this.state = "idle";
                this.updateButtonStates();
                document.getElementById("status-text").textContent = "Ready";
            } else {
                setTimeout(checkDone, 200);
            }
        };
        checkDone();
    }

    onClearClick() {
        document.getElementById("transcript").textContent = "";
        this.client.reset();
        this.updateStats();
        this.hideError();
    }

    updateButtonStates() {
        const start = document.getElementById("btn-start");
        const stop = document.getElementById("btn-stop");
        const clear = document.getElementById("btn-clear");

        switch (this.state) {
            case "idle":
                start.disabled = false;
                stop.disabled = true;
                clear.disabled = false;
                break;
            case "requesting_mic":
            case "stopping":
                start.disabled = true;
                stop.disabled = true;
                clear.disabled = true;
                break;
            case "recording":
                start.disabled = true;
                stop.disabled = false;
                clear.disabled = true;
                break;
            case "error":
                start.disabled = false;
                stop.disabled = true;
                clear.disabled = false;
                break;
        }
    }

    appendTranscript(text) {
        const el = document.getElementById("transcript");
        el.textContent += text;
        el.scrollTop = el.scrollHeight;
    }

    showError(message) {
        const container = document.getElementById("error-container");
        const text = document.getElementById("error-text");
        text.textContent = message;
        container.hidden = false;
    }

    hideError() {
        document.getElementById("error-container").hidden = true;
    }

    updateStats() {
        const { sent, done } = this.client.stats;
        document.getElementById("stats-text").textContent =
            `Chunks: ${sent} sent / ${done} done`;

        const avg = this.client.avgLatency;
        document.getElementById("latency-text").textContent =
            avg > 0 ? `Latency: ~${(avg / 1000).toFixed(1)}s avg` : "Latency: --";

        if (this.state === "recording") {
            document.getElementById("status-text").textContent =
                `Recording (chunk #${this.capture.chunkIndex})`;
        }
    }

    startLevelMeter() {
        const bar = document.getElementById("level-bar");
        const update = () => {
            const level = this.capture.getAudioLevel();
            bar.style.width = `${level * 100}%`;
            this.levelAnimationId = requestAnimationFrame(update);
        };
        update();
    }

    stopLevelMeter() {
        if (this.levelAnimationId !== null) {
            cancelAnimationFrame(this.levelAnimationId);
            this.levelAnimationId = null;
        }
        document.getElementById("level-bar").style.width = "0%";
    }
}

// --- Bootstrap ---
document.addEventListener("DOMContentLoaded", () => {
    const app = new UIController();
    app.init();
});
