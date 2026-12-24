/**
 * Capture in the audio rendering thread when possible. Personal screen bundles
 * are self-contained, so the module has no network imports or runtime inputs.
 * Its output remains silent. Audio is never looped back to the speakers.
 */
const workletSource = `
  class CaptureInput extends AudioWorkletProcessor {
    process(inputs) {
      if (inputs[0].length) this.port.postMessage(inputs[0]);
      return true;
    }
  }
  registerProcessor("savia-capture-input", CaptureInput);
`;

type ReceiveAudio = (microphone: Float32Array, shared?: Float32Array) => void;

export async function captureInput(
  context: AudioContext,
  channels: number,
  receive: ReceiveAudio,
  interrupted: () => void,
): Promise<{ node: AudioNode; dispose: () => void }> {
  if (context.audioWorklet && typeof AudioWorkletNode !== "undefined") {
    const url = URL.createObjectURL(
      new Blob([workletSource], { type: "text/javascript" }),
    );
    try {
      await context.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(context, "savia-capture-input", {
        channelCount: channels,
        channelCountMode: "explicit",
        outputChannelCount: [1],
      });
      node.port.onmessage = ({ data }: MessageEvent<Float32Array[]>) =>
        receive(data[0], data[1]);
      node.onprocessorerror = interrupted;
      return {
        node,
        dispose: () => {
          node.onprocessorerror = null;
          node.port.onmessage = null;
          node.port.close();
          node.disconnect();
        },
      };
    } catch (error) {
      // A browser policy can block worklet modules while permitting Web Audio.
      if (context.state === "closed" || !context.createScriptProcessor)
        throw error;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const node = context.createScriptProcessor(2048, channels, 1);
  node.onaudioprocess = ({ inputBuffer }) =>
    receive(
      inputBuffer.getChannelData(0),
      channels === 2 ? inputBuffer.getChannelData(1) : undefined,
    );
  return {
    node,
    dispose: () => {
      node.onaudioprocess = null;
      node.disconnect();
    },
  };
}
