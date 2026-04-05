import { NgModule } from '@angular/core';
import { LucideAngularModule } from 'lucide-angular';
import {
  Video,
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  VideoOff,
  RefreshCw,
  X,
  PhoneIncoming,
  Copy,
  Check,
  Signal,
  SignalHigh,
  SignalMedium,
  SignalLow,
  MessageSquare,
  Send,
} from 'lucide-angular';

@NgModule({
  imports: [
    LucideAngularModule.pick({
      Video,
      Phone,
      PhoneOff,
      Mic,
      MicOff,
      VideoOff,
      RefreshCw,
      X,
      PhoneIncoming,
      Copy,
      Check,
      Signal,
      SignalHigh,
      SignalMedium,
      SignalLow,
      MessageSquare,
      Send,
    }),
  ],
  exports: [LucideAngularModule],
})
export class AppIconsModule {}
