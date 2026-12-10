export const NotificationService = {
  async requestPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    if (Notification.permission === 'granted' || Notification.permission === 'denied') {
      return Notification.permission;
    }
    try {
      return await Notification.requestPermission();
    } catch {
      return 'default';
    }
  },

  checkRituals(): void {
    // Client-side ritual check hook (non-intrusive)
  },

  triggerProactiveImpulse(): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('klar-proactive-impulse'));
    }
  },

  promptDateReflection(name: string): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('klar-date-reflection', { detail: { name } }),
      );
    }
  },
};
