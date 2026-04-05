import {
  Component,
  OnInit,
  OnDestroy,
  ViewChild,
  ElementRef,
  ChangeDetectorRef,
} from '@angular/core';
import { PeerService } from '../services/peer.service';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { AppIconsModule } from './app-icons.module';
import type { ChatMessage } from '../models/chat-message';

@Component({
  selector: 'app-root',
  imports: [FormsModule, CommonModule, AppIconsModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  myId = '';
  remotePeerId = '';
  incomingCallerId = '';
  isIncomingCall = false;
  isCallActive = false;
  dialError = '';
  copyFeedback = false;

  chatMessages: ChatMessage[] = [];
  chatDraft = '';
  /** Mobile / narrow: slide-over open state */
  chatDrawerOpen = false;
  /** Desktop layout: chat column always in view */
  chatSidebarVisible = false;
  unreadChatCount = 0;

  isMuted = false;
  isCameraOff = false;
  callDuration = '00:00';
  connectionQuality: 'excellent' | 'good' | 'poor' | 'unknown' = 'unknown';

  private callStartTime = 0;
  private timerInterval: ReturnType<typeof setInterval> | null = null;
  private qualityInterval: ReturnType<typeof setInterval> | null = null;
  private callEndedSub?: Subscription;
  private chatMsgSub?: Subscription;
  private mq?: MediaQueryList;
  private mqListener?: (e: MediaQueryListEvent) => void;

  @ViewChild('myVideo') myVideo!: ElementRef<HTMLVideoElement>;
  @ViewChild('remoteVideo') remoteVideo!: ElementRef<HTMLVideoElement>;
  @ViewChild('chatScroll') chatScroll!: ElementRef<HTMLDivElement>;

  constructor(
    private peerService: PeerService,
    private cdr: ChangeDetectorRef,
  ) {}

  async ngOnInit() {
    this.myId = await this.peerService.initPeer();
    await this.peerService.initMedia();

    this.callEndedSub = this.peerService.callEnded$.subscribe(() => {
      if (this.isCallActive) {
        this.teardownCallUi();
      }
    });

    this.peerService.onIncomingCall((callerId) => {
      this.dialError = '';
      this.incomingCallerId = callerId;
      this.isIncomingCall = true;
      this.cdr.detectChanges();
    });

    this.mq = window.matchMedia('(min-width: 900px)');
    this.chatSidebarVisible = this.mq.matches;
    this.mqListener = (e: MediaQueryListEvent) => {
      this.chatSidebarVisible = e.matches;
      if (e.matches) {
        this.chatDrawerOpen = false;
      }
      this.cdr.detectChanges();
    };
    this.mq.addEventListener('change', this.mqListener);

    this.chatMsgSub = this.peerService.chatMessage$.subscribe((msg) => {
      this.chatMessages = [...this.chatMessages, msg];
      if (!msg.own && !this.isChatPanelVisible()) {
        this.unreadChatCount++;
      }
      this.cdr.detectChanges();
      queueMicrotask(() => this.scrollChatToBottom());
    });
  }

  ngOnDestroy() {
    this.stopCallTimers();
    this.callEndedSub?.unsubscribe();
    this.chatMsgSub?.unsubscribe();
    if (this.mq && this.mqListener) {
      this.mq.removeEventListener('change', this.mqListener);
    }
  }

  isChatPanelVisible(): boolean {
    return this.chatSidebarVisible || this.chatDrawerOpen;
  }

  openChatDrawer(): void {
    this.chatDrawerOpen = true;
    this.unreadChatCount = 0;
    queueMicrotask(() => this.scrollChatToBottom());
  }

  closeChatDrawer(): void {
    this.chatDrawerOpen = false;
  }

  sendChatFromInput(event: Event): void {
    const ke = event as KeyboardEvent;
    if (ke.key === 'Enter' && !ke.shiftKey) {
      ke.preventDefault();
      this.submitChat();
    }
  }

  submitChat(): void {
    const ok = this.peerService.sendChatMessage(this.chatDraft);
    if (ok) {
      this.chatDraft = '';
    }
    queueMicrotask(() => this.scrollChatToBottom());
  }

  formatChatTime(at: number): string {
    const d = new Date(at);
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  private scrollChatToBottom(): void {
    const el = this.chatScroll?.nativeElement;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }

  get qualityIconName(): string {
    const map = {
      excellent: 'signal-high',
      good: 'signal-medium',
      poor: 'signal-low',
      unknown: 'signal',
    } as const;
    return map[this.connectionQuality];
  }

  get qualityColor(): string {
    const map = {
      excellent: '#34d399',
      good: '#fbbf24',
      poor: '#f87171',
      unknown: '#94a3b8',
    };
    return map[this.connectionQuality];
  }

  async copyMyId() {
    if (!this.myId) return;
    try {
      await navigator.clipboard.writeText(this.myId);
      this.copyFeedback = true;
      this.cdr.detectChanges();
      setTimeout(() => {
        this.copyFeedback = false;
        this.cdr.detectChanges();
      }, 2000);
    } catch {
      // Clipboard may be denied; ignore
    }
  }

  async call() {
    const id = this.peerService.normalizePeerId(this.remotePeerId);
    if (!id) {
      this.dialError = 'Enter a Peer ID to start a call.';
      return;
    }
    if (id === this.myId) {
      this.dialError = 'Use the other tab’s ID — you can’t call yourself.';
      return;
    }
    if (!this.peerService.isSignalingReady()) {
      this.dialError =
        'Not connected to the call server. Wait until your ID appears, or refresh the page.';
      return;
    }

    const mediaOk = await this.peerService.ensureLocalStream();
    if (!mediaOk) {
      this.dialError = 'Allow camera and microphone to place a call.';
      return;
    }

    this.dialError = '';
    this.remotePeerId = id;
    this.isCallActive = true;
    this.cdr.detectChanges();

    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    this.cdr.detectChanges();

    const local = this.myVideo?.nativeElement;
    const stream = this.peerService.stream;
    if (!local || !stream) {
      this.teardownCallUi();
      this.dialError = 'Could not start the local video preview. Try again.';
      this.cdr.detectChanges();
      return;
    }
    local.srcObject = stream;

    const onFail = () => {
      this.teardownCallUi();
      this.dialError =
        'Could not start the call. Check the Peer ID, wait for the other tab to show its ID, and try again. If it keeps failing, refresh both tabs.';
      this.cdr.detectChanges();
    };

    const ok = this.peerService.callPeer(
      id,
      (remote) => {
        if (this.remoteVideo?.nativeElement) {
          this.remoteVideo.nativeElement.srcObject = remote;
        }
        this.peerService.openChatAsCaller(id);
        this.startCallTimers();
        this.cdr.detectChanges();
      },
      onFail,
    );

    if (!ok) {
      onFail();
    }
  }

  async acceptCall() {
    this.dialError = '';
    const mediaOk = await this.peerService.ensureLocalStream();
    if (!mediaOk) {
      this.dialError = 'Allow camera and microphone to answer the call.';
      return;
    }

    const partnerId = this.incomingCallerId;
    if (partnerId) {
      this.remotePeerId = partnerId;
    }

    this.isIncomingCall = false;
    this.incomingCallerId = '';
    this.isCallActive = true;
    this.cdr.detectChanges();

    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    this.cdr.detectChanges();

    const local = this.myVideo?.nativeElement;
    const stream = this.peerService.stream;
    if (!local || !stream) {
      this.isCallActive = false;
      this.isIncomingCall = true;
      this.incomingCallerId = partnerId;
      this.dialError = 'Could not open the call screen. Try Accept again.';
      this.cdr.detectChanges();
      return;
    }
    local.srcObject = stream;

    this.peerService.acceptCall((remote) => {
      if (this.remoteVideo?.nativeElement) {
        this.remoteVideo.nativeElement.srcObject = remote;
      }
      this.startCallTimers();
      this.cdr.detectChanges();
    });
  }

  rejectCall() {
    this.isIncomingCall = false;
    this.incomingCallerId = '';
    this.dialError = '';
    this.peerService.rejectCall();
  }

  endCall() {
    this.peerService.endCall();
    this.teardownCallUi();
  }

  private teardownCallUi() {
    this.clearVideoElements();
    this.isCallActive = false;
    this.isMuted = false;
    this.isCameraOff = false;
    this.connectionQuality = 'unknown';
    this.chatMessages = [];
    this.chatDraft = '';
    this.chatDrawerOpen = false;
    this.unreadChatCount = 0;
    this.stopCallTimers();
    this.cdr.detectChanges();
  }

  private clearVideoElements() {
    const local = this.myVideo?.nativeElement;
    const remote = this.remoteVideo?.nativeElement;
    if (local) local.srcObject = null;
    if (remote) remote.srcObject = null;
  }

  toggleMute() {
    this.isMuted = this.peerService.toggleMute();
  }

  toggleCamera() {
    this.isCameraOff = this.peerService.toggleCamera();
  }

  async switchCamera() {
    try {
      await this.peerService.switchCamera();
      const v = this.myVideo?.nativeElement;
      const s = this.peerService.stream;
      if (v && s) {
        v.srcObject = s;
      }
    } catch (err) {
      console.error('Camera switch failed:', err);
    }
  }

  private startCallTimers() {
    this.callStartTime = Date.now();

    this.timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.callStartTime) / 1000);
      const m = Math.floor(elapsed / 60)
        .toString()
        .padStart(2, '0');
      const s = (elapsed % 60).toString().padStart(2, '0');
      this.callDuration = `${m}:${s}`;
      this.cdr.detectChanges();
    }, 1000);

    this.qualityInterval = setInterval(async () => {
      this.connectionQuality = await this.peerService.getConnectionQuality();
      this.cdr.detectChanges();
    }, 3000);
  }

  private stopCallTimers() {
    if (this.timerInterval != null) clearInterval(this.timerInterval);
    if (this.qualityInterval != null) clearInterval(this.qualityInterval);
    this.timerInterval = null;
    this.qualityInterval = null;
    this.callDuration = '00:00';
  }
}
