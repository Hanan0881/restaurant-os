let notificationAudioContext: AudioContext | null = null;

export function getNotificationAudioContext() {
  if (!notificationAudioContext) {
    notificationAudioContext = new window.AudioContext();
  }
  return notificationAudioContext;
}
