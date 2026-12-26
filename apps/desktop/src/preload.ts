import { contextBridge, ipcRenderer } from 'electron';

/** The small surface the web app may use when it runs inside the desktop app. */
contextBridge.exposeInMainWorld('questwrightDesktop', {
  hasApiKey: (): Promise<boolean> => ipcRenderer.invoke('qw:hasKey'),
  setApiKey: (key: string | null): Promise<boolean> => ipcRenderer.invoke('qw:setKey', key),
  setImageKey: (service: string, key: string | null): Promise<boolean> => ipcRenderer.invoke('qw:setImageKey', service, key),
  hasVoiceKey: (): Promise<boolean> => ipcRenderer.invoke('qw:hasVoiceKey'),
  setVoiceKey: (key: string | null): Promise<boolean> => ipcRenderer.invoke('qw:setVoiceKey', key),
  narrate: (text: string, voice: string, model: string): Promise<Uint8Array> => ipcRenderer.invoke('qw:narrate', text, voice, model),
  info: (): Promise<{ version: string; platform: string; keyEncrypted: boolean }> => ipcRenderer.invoke('qw:info'),
  openStudio: (characterJson: string, launch: boolean): Promise<string | null> => ipcRenderer.invoke('qw:openStudio', characterJson, launch),
});
