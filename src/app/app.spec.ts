import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { PeerService } from '../services/peer.service';
import { of } from 'rxjs';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        {
          provide: PeerService,
          useValue: {
            initPeer: () => Promise.resolve('test-peer-id'),
            initMedia: () => Promise.resolve({} as MediaStream),
            onIncomingCall: () => {},
            callEnded$: of(),
            chatMessage$: of(),
            openChatAsCaller: () => {},
            sendChatMessage: () => false,
          },
        },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should show lobby heading after init', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.meet-card__heading')?.textContent).toContain('Ready to join');
  });
});
