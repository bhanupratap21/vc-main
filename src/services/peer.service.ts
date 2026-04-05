import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import Peer from 'peerjs';
import type { ChatMessage } from '../models/chat-message';

@Injectable({
  providedIn: 'root',
})
export class PeerService {
  peer: Peer | undefined;
  currentCall: any;
  stream: MediaStream | undefined;
  myId = '';
  incomingCall: any;

  /** Remote peer id for the active call (used to validate data connections). */
  chatPartnerId: string | null = null;

  private currentFacingMode: 'user' | 'environment' = 'user';
  private readonly callEndedSubject = new Subject<void>();
  readonly callEnded$ = this.callEndedSubject.asObservable();

  private chatConn: any = null;
  private readonly chatMessageSubject = new Subject<ChatMessage>();
  readonly chatMessage$ = this.chatMessageSubject.asObservable();

  initPeer(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.peer) this.peer.destroy();
      this.peer = new Peer();

      const onBootstrapError = (err: unknown) => {
        console.error('PeerJS error (signaling):', err);
        this.peer?.off('error', onBootstrapError);
        reject(err);
      };
      this.peer.on('error', onBootstrapError);

      this.peer.on('open', (id: string) => {
        this.peer?.off('error', onBootstrapError);
        this.myId = id;
        this.registerDataConnectionListener();
        this.peer?.on('error', (err: unknown) => {
          console.error('PeerJS error:', err);
        });
        resolve(id);
      });
    });
  }

  async initMedia(): Promise<MediaStream> {
    this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    return this.stream;
  }

  /** Trim invisible chars / bad dashes so pasted IDs match PeerJS rules. */
  normalizePeerId(raw: string): string {
    return raw
      .trim()
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/[\u2013\u2014]/g, '-');
  }

  /** (Re)acquire camera/mic if stream is missing or all tracks have ended. */
  async ensureLocalStream(): Promise<boolean> {
    try {
      const tracks = this.stream?.getTracks() ?? [];
      const hasLive = tracks.some((t) => t.readyState === 'live');
      if (hasLive) return true;
      this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      return true;
    } catch (e) {
      console.error('getUserMedia failed:', e);
      return false;
    }
  }

  isSignalingReady(): boolean {
    return !!this.peer && !this.peer.destroyed && this.peer.open && !this.peer.disconnected;
  }

  onIncomingCall(callback: (callerPeerId: string) => void) {
    this.peer?.on('call', (call: any) => {
      this.incomingCall = call;
      callback(typeof call?.peer === 'string' ? call.peer : '');
    });
  }

  acceptCall(onStream: (stream: MediaStream) => void) {
    this.currentCall = this.incomingCall;
    this.incomingCall = null;
    this.chatPartnerId = typeof this.currentCall?.peer === 'string' ? this.currentCall.peer : null;
    if (!this.stream) {
      console.error('No local stream to answer with');
      return;
    }
    this.currentCall.answer(this.stream);
    this.attachCallStreamHandlers(this.currentCall, onStream);
  }

  rejectCall() {
    this.incomingCall?.close();
    this.incomingCall = null;
  }

  callPeer(
    peerId: string,
    onStream: (stream: MediaStream) => void,
    onFailure?: () => void,
  ): boolean {
    if (!this.peer) {
      console.error('callPeer: no Peer instance');
      onFailure?.();
      return false;
    }
    if (this.peer.destroyed || !this.peer.open || this.peer.disconnected) {
      console.error('callPeer: Peer not connected to signaling server', {
        destroyed: this.peer.destroyed,
        open: this.peer.open,
        disconnected: this.peer.disconnected,
      });
      onFailure?.();
      return false;
    }
    if (!this.stream) {
      console.error('callPeer: no local MediaStream (camera/mic required)');
      onFailure?.();
      return false;
    }
    this.chatPartnerId = peerId;
    this.currentCall = this.peer.call(peerId, this.stream);
    if (!this.currentCall) {
      console.error(
        'peer.call() returned no connection — usually disconnected signaling or missing stream',
      );
      this.chatPartnerId = null;
      onFailure?.();
      return false;
    }
    this.attachCallStreamHandlers(this.currentCall, onStream);
    return true;
  }

  /**
   * Caller opens the data channel after the remote party has answered (stream received).
   * Callee only receives connections via registerDataConnectionListener.
   */
  openChatAsCaller(remotePeerId: string): void {
    if (!this.peer || !remotePeerId) return;
    this.closeChatConnectionOnly();
    const conn = this.peer.connect(remotePeerId, { reliable: true, serialization: 'json' });
    if (!conn) return;
    conn.on('open', () => {
      if (this.chatPartnerId && conn.peer !== this.chatPartnerId) {
        conn.close();
        return;
      }
      this.attachOutboundChat(conn);
    });
    conn.on('error', (err: unknown) => console.error('Chat connection error:', err));
  }

  sendChatMessage(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || !this.chatConn) return false;
    const open = typeof this.chatConn.open === 'boolean' ? this.chatConn.open : true;
    if (!open) return false;

    const payload = { type: 'chat' as const, text: trimmed.slice(0, 4000), at: Date.now() };
    try {
      this.chatConn.send(payload);
      this.chatMessageSubject.next({
        text: payload.text,
        own: true,
        at: payload.at,
      });
      return true;
    } catch {
      return false;
    }
  }

  endCall() {
    this.closeChatConnectionOnly();
    this.chatPartnerId = null;
    this.currentCall?.close();
    this.currentCall = null;
  }

  toggleMute(): boolean {
    const audioTrack = this.stream?.getAudioTracks()[0];
    if (!audioTrack) return false;
    audioTrack.enabled = !audioTrack.enabled;
    return !audioTrack.enabled;
  }

  toggleCamera(): boolean {
    const videoTrack = this.stream?.getVideoTracks()[0];
    if (!videoTrack) return false;
    videoTrack.enabled = !videoTrack.enabled;
    return !videoTrack.enabled;
  }

  async switchCamera(): Promise<void> {
    if (!this.stream) return;
    this.currentFacingMode = this.currentFacingMode === 'user' ? 'environment' : 'user';

    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: this.currentFacingMode },
      audio: false,
    });

    const newVideoTrack = newStream.getVideoTracks()[0];
    const oldVideoTrack = this.stream.getVideoTracks()[0];

    this.stream.removeTrack(oldVideoTrack);
    this.stream.addTrack(newVideoTrack);
    oldVideoTrack.stop();

    newStream.getAudioTracks().forEach((t) => {
      t.stop();
    });

    if (this.currentCall) {
      const sender = this.currentCall.peerConnection
        ?.getSenders()
        ?.find((s: RTCRtpSender) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(newVideoTrack);
    }
  }

  async getConnectionQuality(): Promise<'excellent' | 'good' | 'poor' | 'unknown'> {
    if (!this.currentCall?.peerConnection) return 'unknown';

    const stats = await this.currentCall.peerConnection.getStats();
    let rtt: number | null = null;
    let packetLoss: number | null = null;

    stats.forEach((report: any) => {
      if (report.type === 'remote-inbound-rtp' && report.kind === 'video') {
        rtt = report.roundTripTime ?? null;
        const sent = report.packetsSent ?? 0;
        const lost = report.packetsLost ?? 0;
        packetLoss = sent > 0 ? (lost / sent) * 100 : 0;
      }
    });

    if (rtt === null) return 'unknown';
    if (rtt < 0.1 && (packetLoss ?? 0) < 2) return 'excellent';
    if (rtt < 0.3 && (packetLoss ?? 0) < 5) return 'good';
    return 'poor';
  }

  private registerDataConnectionListener(): void {
    this.peer?.on('connection', (conn: any) => {
      conn.on('open', () => {
        if (this.chatPartnerId && conn.peer !== this.chatPartnerId) {
          conn.close();
          return;
        }
        if (this.chatConn && this.chatConn !== conn) {
          try {
            this.chatConn.close();
          } catch {
            /* ignore */
          }
        }
        this.chatConn = conn;
        this.wireChatData(conn);
      });
    });
  }

  private attachOutboundChat(conn: any): void {
    if (this.chatConn && this.chatConn !== conn) {
      try {
        this.chatConn.close();
      } catch {
        /* ignore */
      }
    }
    this.chatConn = conn;
    this.wireChatData(conn);
  }

  private wireChatData(conn: any): void {
    conn.on('data', (data: unknown) => this.handleIncomingChatPayload(data));
    conn.on('close', () => {
      if (this.chatConn === conn) {
        this.chatConn = null;
      }
    });
  }

  private handleIncomingChatPayload(data: unknown): void {
    if (!data || typeof data !== 'object' || data === null) return;
    const d = data as Record<string, unknown>;
    if (d['type'] !== 'chat' || typeof d['text'] !== 'string') return;
    const text = d['text'].slice(0, 4000);
    const at = typeof d['at'] === 'number' ? d['at'] : Date.now();
    this.chatMessageSubject.next({ text, own: false, at });
  }

  private closeChatConnectionOnly(): void {
    if (this.chatConn) {
      try {
        this.chatConn.close();
      } catch {
        /* ignore */
      }
      this.chatConn = null;
    }
  }

  private attachCallStreamHandlers(call: any, onStream: (stream: MediaStream) => void) {
    call.on('stream', (remoteStream: MediaStream) => onStream(remoteStream));
    call.on('close', () => {
      if (this.currentCall === call) {
        this.currentCall = null;
        this.closeChatConnectionOnly();
        this.chatPartnerId = null;
        this.callEndedSubject.next();
      }
    });
    call.on('error', (err: unknown) => {
      console.error('Media connection error:', err);
      if (this.currentCall === call) {
        this.currentCall = null;
        this.closeChatConnectionOnly();
        this.chatPartnerId = null;
        this.callEndedSubject.next();
      }
    });
  }
}
