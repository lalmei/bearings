"use client"

import { useEffect, useId, useState } from "react"
import { Switch } from "./ui/switch"
import { FolderOpen } from "lucide-react"
import { invoke } from "@tauri-apps/api/core"
import { useConfig, NotificationSettings } from "@/contexts/ConfigContext"
import { useTheme, type CaptionAppearance } from "@/contexts/ThemeContext"
import { AppearanceSelect } from "@/components/AppearanceSelect"

export function PreferenceSettings() {
  const appearanceId = useId();
  const { captions, setCaptions } = useTheme();

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <div>
          <label htmlFor={appearanceId} className="mb-2 block text-lg font-semibold">Appearance</label>
          <p id={`${appearanceId}-description`} className="text-sm text-muted-foreground">
            System follows your device appearance.
          </p>
        </div>
        <AppearanceSelect
          id={appearanceId}
          descriptionId={`${appearanceId}-description`}
          className="min-w-28 px-3 py-2"
        />
      </section>
      <section className="grid gap-3 rounded-lg border bg-card p-6 text-card-foreground">
        <h2 className="text-lg font-semibold">Caption display</h2>
        <label className="flex flex-wrap items-center justify-between gap-3">
          Caption size <output>{captions.size} px</output>
          <input type="range" min="16" max="36" value={captions.size} onChange={event =>
            setCaptions({ ...captions, size: event.currentTarget.valueAsNumber })} />
        </label>
        <label className="flex flex-wrap items-center justify-between gap-3">
          Line spacing
          <select className="rounded-md border border-input bg-card p-2" value={captions.spacing} onChange={event =>
            setCaptions({ ...captions, spacing: event.target.value as CaptionAppearance['spacing'] })}>
            <option value="standard">Standard</option><option value="relaxed">Relaxed</option><option value="wide">Wide</option>
          </select>
        </label>
        <label className="flex flex-wrap items-center justify-between gap-3">
          Speaker colors
          <select className="rounded-md border border-input bg-card p-2" value={captions.palette} onChange={event =>
            setCaptions({ ...captions, palette: event.target.value as CaptionAppearance['palette'] })}>
            <option value="standard">Standard</option><option value="blue-orange">Blue and orange</option><option value="mono">Monochrome</option>
          </select>
        </label>
        <div className="bearings-caption-preview">
          <p><strong className="bearings-speaker" data-speaker-tone="0">Maya</strong> Could you say that again?</p>
          <p><strong className="bearings-speaker" data-speaker-tone="1">You</strong> Let’s meet by the window.</p>
        </div>
      </section>
      <GeneralPreferences />
    </div>
  );
}

function GeneralPreferences() {
  const {
    notificationSettings,
    storageLocations,
    isLoadingPreferences,
    loadPreferences,
    updateNotificationSettings
  } = useConfig();

  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [previousNotificationsEnabled, setPreviousNotificationsEnabled] = useState<boolean | null>(null);

  // Lazy load preferences on mount (only loads if not already cached)
  useEffect(() => {
    loadPreferences();
  }, [loadPreferences]);

  // Update notificationsEnabled when notificationSettings are loaded from global state
  useEffect(() => {
    if (notificationSettings) {
      // Notification enabled means both started and stopped notifications are enabled
      const enabled =
        notificationSettings.notification_preferences.show_recording_started &&
        notificationSettings.notification_preferences.show_recording_stopped;
      setNotificationsEnabled(enabled);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(enabled);
        setIsInitialLoad(false);
      }
    } else if (!isLoadingPreferences) {
      // If not loading and no settings, use default
      setNotificationsEnabled(true);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(true);
        setIsInitialLoad(false);
      }
    }
  }, [notificationSettings, isLoadingPreferences, isInitialLoad])

  useEffect(() => {
    // Skip update on initial load or if value hasn't actually changed
    if (isInitialLoad || notificationsEnabled === null || notificationsEnabled === previousNotificationsEnabled) return;
    if (!notificationSettings) return;

    const handleUpdateNotificationSettings = async () => {
      console.log("Updating notification settings to:", notificationsEnabled);

      try {
        // Update the notification preferences
        const updatedSettings: NotificationSettings = {
          ...notificationSettings,
          notification_preferences: {
            ...notificationSettings.notification_preferences,
            show_recording_started: notificationsEnabled,
            show_recording_stopped: notificationsEnabled,
          }
        };

        console.log("Calling updateNotificationSettings with:", updatedSettings);
        await updateNotificationSettings(updatedSettings);
        setPreviousNotificationsEnabled(notificationsEnabled);
        console.log("Successfully updated notification settings to:", notificationsEnabled);

      } catch (error) {
        console.error('Failed to update notification settings:', error);
      }
    };

    handleUpdateNotificationSettings();
  }, [notificationsEnabled, notificationSettings, isInitialLoad, previousNotificationsEnabled, updateNotificationSettings])

  const handleOpenFolder = async (folderType: 'database' | 'models' | 'recordings') => {
    try {
      switch (folderType) {
        case 'database':
          await invoke('open_database_folder');
          break;
        case 'models':
          await invoke('open_models_folder');
          break;
        case 'recordings':
          await invoke('open_recordings_folder');
          break;
      }

    } catch (error) {
      console.error(`Failed to open ${folderType} folder:`, error);
    }
  };

  // Show loading only if we're actually loading and don't have cached data
  if (isLoadingPreferences && !notificationSettings && !storageLocations) {
    return <div className="max-w-2xl mx-auto p-6">Loading Preferences...</div>
  }

  // Show loading if notificationsEnabled hasn't been determined yet
  if (notificationsEnabled === null && !isLoadingPreferences) {
    return <div className="max-w-2xl mx-auto p-6">Loading Preferences...</div>
  }

  // Ensure we have a boolean value for the Switch component
  const notificationsEnabledValue = notificationsEnabled ?? false;

  return (
    <div className="space-y-6">
      {/* Notifications Section */}
      <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="mb-2 text-lg font-semibold">Notifications</h3>
            <p className="text-sm text-muted-foreground">Enable or disable notifications of start and end of meeting</p>
          </div>
          <Switch checked={notificationsEnabledValue} onCheckedChange={setNotificationsEnabled} />
        </div>
      </div>

      {/* Data Storage Locations Section */}
      <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <h3 className="mb-4 text-lg font-semibold">Data Storage Locations</h3>
        <p className="mb-6 text-sm text-muted-foreground">
          View and access where Bearings stores your data
        </p>

        <div className="space-y-4">
          {/* Database Location */}
          {/* <div className="p-4 border rounded-lg bg-gray-50">
            <div className="font-medium mb-2">Database</div>
            <div className="text-sm text-gray-600 mb-3 break-all font-mono text-xs">
              {storageLocations?.database || 'Loading...'}
            </div>
            <button
              onClick={() => handleOpenFolder('database')}
              className="flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-100 transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              Open Folder
            </button>
          </div> */}

          {/* Models Location */}
          {/* <div className="p-4 border rounded-lg bg-gray-50">
            <div className="font-medium mb-2">Whisper Models</div>
            <div className="text-sm text-gray-600 mb-3 break-all font-mono text-xs">
              {storageLocations?.models || 'Loading...'}
            </div>
            <button
              onClick={() => handleOpenFolder('models')}
              className="flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-100 transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              Open Folder
            </button>
          </div> */}

          {/* Recordings Location */}
          <div className="rounded-lg border bg-muted p-4">
            <div className="font-medium mb-2">Meeting Recordings</div>
            <div className="mb-3 break-all font-mono text-xs text-muted-foreground">
              {storageLocations?.recordings || 'Loading...'}
            </div>
            <button
              onClick={() => handleOpenFolder('recordings')}
              className="flex items-center gap-2 rounded-md border border-input px-3 py-2 text-sm transition-colors hover:bg-accent"
            >
              <FolderOpen className="w-4 h-4" />
              Open Folder
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-md bg-secondary p-3">
          <p className="text-xs text-secondary-foreground">
            <strong>Note:</strong> Database and models are stored together in your application data directory for unified management.
          </p>
        </div>
      </div>

    </div>
  )
}
