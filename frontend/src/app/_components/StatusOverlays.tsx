interface StatusOverlaysProps {
  isProcessing: boolean;
  isSaving: boolean;
}

export function StatusOverlays({ isProcessing, isSaving }: StatusOverlaysProps) {
  const message = isSaving ? 'Saving transcript…' : isProcessing ? 'Finalizing transcription…' : null;
  return message && <p className="bearings-recording-status" role="status">{message}</p>;
}
