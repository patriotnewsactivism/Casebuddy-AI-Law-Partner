/**
 * AITeamHub — the unified CaseBuddy conversation surface.
 *
 * Ask CaseBuddy is the default front door: users describe the problem or work
 * they need and CaseBuddy routes it automatically. Specialist chat and the
 * firm phone system remain available for users who want a narrower interaction.
 */

import React from 'react';
import { MessageSquare, PhoneCall, Sparkles } from 'lucide-react';
import HubTabs from './HubTabs';

const AskCaseBuddy = React.lazy(() => import('./AskCaseBuddy'));
const LegalTeam    = React.lazy(() => import('./LegalTeam'));
const FirmPhone    = React.lazy(() => import('./FirmPhone'));

const AITeamHub: React.FC = () => (
  <HubTabs
    tabs={[
      {
        id: 'ask',
        label: 'Ask CaseBuddy',
        icon: <Sparkles size={15} />,
        badge: 'Auto-route',
        render: () => <AskCaseBuddy />,
      },
      {
        id: 'specialists',
        label: 'AI Attorneys',
        icon: <MessageSquare size={15} />,
        render: () => <LegalTeam />,
      },
      {
        id: 'phone',
        label: 'Firm Phone',
        icon: <PhoneCall size={15} />,
        badge: 'Live',
        render: () => <FirmPhone />,
      },
    ]}
  />
);

export default AITeamHub;
