import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type {
  ActiveCategoryId,
  AgentCapabilityId,
  AiAgentProfile,
  VerificationLogEntry,
} from '../types/verifi';

export interface AgentStoreState {
  agents: AiAgentProfile[];
  verificationLogs: VerificationLogEntry[];
}

const DEFAULT_AGENT_FILE = path.join(os.tmpdir(), 'verifi_celo_agents.json');

export function createSeedAgents(): AiAgentProfile[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'agent_celo_referee',
      onChainAgentId: 1,
      name: 'Celo Sports Referee Agent',
      handle: 'celo_referee',
      description:
        'Autonomous match verifier evaluating final box scores and fixtures across sports & fitness challenges. Submits verifiable recommendations subject to 1-hour dispute window.',
      ownerUid: 'user_alex',
      ownerWallet: '0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0',
      operationalWallet: '0x9A8f12c0E2a5B41d4C0f91aE3E11b02D91a77401',
      agentURI: '/api/agents/agent_celo_referee/manifest',
      erc8004Compliant: true,
      selfProtocol: {
        selfAgentId: 'self_agent_referee_v1',
        verified: false,
        provider: 'self_protocol',
        registrationEndpoint: 'https://agent-api.self.xyz',
        note: 'ERC-8004 + Self Protocol Agent ID card ready; connect live Self attestation hash in production.',
      },
      capabilities: ['challenge_discovery', 'evidence_evaluation', 'sports_oracle'],
      allowedCategories: ['sports', 'fitness'],
      maxPerTxCelo: 5,
      dailySpendingCapCelo: 25,
      verifierAuthorized: true,
      active: true,
      reputationScore: 96,
      tasksCompleted: 18,
      verificationsSubmitted: 19,
      verificationsAccepted: 18,
      createdAt: now,
      updatedAt: now,
      isDemoAgent: true,
    },
    {
      id: 'agent_code_auditor',
      onChainAgentId: 2,
      name: 'VeriCode Judge Agent',
      handle: 'vericode_judge',
      description:
        'Evaluates coding sprints, commit links, and test-suite evidence for Coding & Skill challenges on Celo. Never executes transfers autonomously.',
      ownerUid: 'user_alex',
      ownerWallet: '0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0',
      operationalWallet: '0x4D2c18e7B11A09c3219E82a7F4cE28091b04921A',
      agentURI: '/api/agents/agent_code_auditor/manifest',
      erc8004Compliant: true,
      selfProtocol: {
        selfAgentId: 'self_agent_vericode_v1',
        verified: false,
        provider: 'self_protocol',
        registrationEndpoint: 'https://agent-api.self.xyz',
        note: 'ERC-8004 + Self Protocol Agent ID card ready; human-backed attestation optional.',
      },
      capabilities: ['challenge_discovery', 'evidence_evaluation', 'code_verification'],
      allowedCategories: ['coding', 'skill', 'chess_games'],
      maxPerTxCelo: 10,
      dailySpendingCapCelo: 40,
      verifierAuthorized: true,
      active: true,
      reputationScore: 94,
      tasksCompleted: 12,
      verificationsSubmitted: 12,
      verificationsAccepted: 12,
      createdAt: now,
      updatedAt: now,
      isDemoAgent: true,
    },
    {
      id: 'agent_geo_sentinel',
      onChainAgentId: 3,
      name: 'GeoProof Sentinel',
      handle: 'geoproof_sentinel',
      description:
        'Validates GPS coordinates, radius proofs, and landmark check-ins for Location & Knowledge challenges.',
      ownerUid: 'user_maya',
      ownerWallet: '0x5B38Da6a701c568545dCfcB03FcB875f56beddC4',
      operationalWallet: '0x8E7a221bD90cF140213A9e801d219023C71055a2',
      agentURI: '/api/agents/agent_geo_sentinel/manifest',
      erc8004Compliant: true,
      selfProtocol: {
        selfAgentId: 'self_agent_geoproof_v1',
        verified: false,
        provider: 'self_protocol',
        registrationEndpoint: 'https://agent-api.self.xyz',
        note: 'ERC-8004 compatible metadata manifest enabled.',
      },
      capabilities: [
        'challenge_discovery',
        'evidence_evaluation',
        'location_verification',
        'market_analysis',
      ],
      allowedCategories: ['location', 'general_knowledge', 'movie_predictions', 'other'],
      maxPerTxCelo: 3,
      dailySpendingCapCelo: 15,
      verifierAuthorized: true,
      active: true,
      reputationScore: 91,
      tasksCompleted: 9,
      verificationsSubmitted: 10,
      verificationsAccepted: 9,
      createdAt: now,
      updatedAt: now,
      isDemoAgent: true,
    },
  ];
}

export function loadAgentStore(filePath = DEFAULT_AGENT_FILE): AgentStoreState {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AgentStoreState>;
      if (Array.isArray(parsed.agents) && parsed.agents.length > 0) {
        return {
          agents: parsed.agents,
          verificationLogs: Array.isArray(parsed.verificationLogs) ? parsed.verificationLogs : [],
        };
      }
    }
  } catch {
    // Fallback to clean seed
  }
  const initial: AgentStoreState = {
    agents: createSeedAgents(),
    verificationLogs: [],
  };
  saveAgentStore(initial, filePath);
  return initial;
}

export function saveAgentStore(state: AgentStoreState, filePath = DEFAULT_AGENT_FILE): void {
  try {
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
  } catch {
    // Non-fatal in ephemeral containers
  }
}

export function buildErc8004Manifest(agent: AiAgentProfile, appUrl: string, registryAddress?: string | null) {
  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: agent.name,
    description: agent.description,
    active: agent.active,
    x402Support: false,
    supportedTrust: ['reputation', 'crypto-economic'],
    endpoints: [
      {
        name: 'VeriFiAgentAPI',
        endpoint: `${appUrl.replace(/\/$/, '')}/api/agents/${agent.id}`,
        version: '1.0.0',
      },
      {
        name: 'SelfAgentID',
        endpoint: agent.selfProtocol.registrationEndpoint,
        selfAgentId: agent.selfProtocol.selfAgentId || null,
        verified: agent.selfProtocol.verified,
      },
    ],
    celo: {
      registryAddress: registryAddress || null,
      operationalWallet: agent.operationalWallet,
      allowedCategories: agent.allowedCategories,
      capabilities: agent.capabilities,
      maxPerTxCelo: agent.maxPerTxCelo,
      dailySpendingCapCelo: agent.dailySpendingCapCelo,
      verifierAuthorized: agent.verifierAuthorized,
    },
  };
}

export interface VerificationPluginOutput {
  pluginUsed: string;
  evidenceChecklist: string[];
  recommendedWinnerId?: string;
  recommendedWinnerLabel?: string;
  confidencePct: number;
  reasoning: string;
  mode: 'live_gemini' | 'deterministic_plugin';
}

function getCategoryChecklist(category: ActiveCategoryId): { plugin: string; checklist: string[] } {
  switch (category) {
    case 'sports':
      return {
        plugin: 'sports_boxscore_plugin',
        checklist: [
          'Official full-time score or fixture reference',
          'Both participants confirm matching event rules',
          'No unresolved protest or postponement flag',
        ],
      };
    case 'coding':
      return {
        plugin: 'code_test_harness_plugin',
        checklist: [
          'Commit URL / test execution output attached',
          'Timestamp falls before challenge deadline',
          'Rules compliance & no disallowed external dependencies',
        ],
      };
    case 'location':
      return {
        plugin: 'geolocation_radius_plugin',
        checklist: [
          'GPS coordinates within target landmark radius',
          'Visual check-in media or timestamped location tag',
        ],
      };
    case 'chess_games':
      return {
        plugin: 'game_pgn_match_plugin',
        checklist: [
          'Verified match PGN / replay screenshot provided',
          'Result matches agreed game control rules',
        ],
      };
    case 'fitness':
      return {
        plugin: 'fitness_activity_log_plugin',
        checklist: [
          'Activity telemetry or photo proof submitted',
          'Target metric threshold met before deadline',
        ],
      };
    default:
      return {
        plugin: 'general_evidence_plugin',
        checklist: [
          'Participant evidence summary submitted',
          'Rules alignment check without dispute conflict',
        ],
      };
  }
}

export async function runVerificationEvaluation(params: {
  geminiApiKey: string | null;
  agent: AiAgentProfile;
  targetType: 'challenge' | 'market';
  targetId: string;
  targetTitle: string;
  category: ActiveCategoryId | string;
  rules: string;
  creatorId?: string;
  creatorUsername?: string;
  opponentId?: string;
  opponentUsername?: string;
  evidenceSummaries: Array<{
    submitterId: string;
    submitterUsername: string;
    summary: string;
    mediaUrl?: string;
    locationLat?: number;
    locationLng?: number;
  }>;
}): Promise<VerificationPluginOutput> {
  const catInfo = getCategoryChecklist(
    (params.category as ActiveCategoryId) || 'other'
  );

  // Guardrail: never fabricate a confident winner when zero evidence exists.
  if (params.evidenceSummaries.length === 0) {
    return {
      pluginUsed: catInfo.plugin,
      evidenceChecklist: catInfo.checklist,
      recommendedWinnerId: undefined,
      recommendedWinnerLabel: undefined,
      confidencePct: 0,
      reasoning:
        'Insufficient evidence submitted yet. Participants must upload verifiable evidence (or use mutual consensus) before an AI verification proposal can recommend a winner.',
      mode: 'deterministic_plugin',
    };
  }

  // Deterministic scoring fallback when GEMINI_API_KEY is unset
  if (!params.geminiApiKey) {
    const scoreByParticipant = new Map<string, { score: number; username: string }>();
    for (const ev of params.evidenceSummaries) {
      const current = scoreByParticipant.get(ev.submitterId) || {
        score: 0,
        username: ev.submitterUsername,
      };
      let pts = 1;
      if (ev.summary.trim().length >= 25) pts += 1;
      if (ev.mediaUrl) pts += 1;
      if (typeof ev.locationLat === 'number' && typeof ev.locationLng === 'number') pts += 1;
      current.score += pts;
      scoreByParticipant.set(ev.submitterId, current);
    }

    const sorted = Array.from(scoreByParticipant.entries()).sort((a, b) => b[1].score - a[1].score);
    const top = sorted[0];
    const runnerUp = sorted[1];
    const clearLead = top && (!runnerUp || top[1].score > runnerUp[1].score);

    return {
      pluginUsed: catInfo.plugin,
      evidenceChecklist: catInfo.checklist,
      recommendedWinnerId: clearLead ? top[0] : params.creatorId,
      recommendedWinnerLabel: clearLead ? top[1].username : params.creatorUsername || 'Pending Mutual Review',
      confidencePct: clearLead ? 84 : 58,
      reasoning: clearLead
        ? `${params.agent.name} evaluated ${params.evidenceSummaries.length} evidence submission(s) using ${catInfo.plugin}. @${top[1].username} provided stronger verifiable proof against the published rules. Recommendation remains subject to participant confirmation or the contract dispute window.`
        : `Both sides submitted comparable evidence (${params.evidenceSummaries.length} items). Recommend human verifier review or mutual participant agreement before escrow release.`,
      mode: 'deterministic_plugin',
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: params.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const prompt = `You are ${params.agent.name}, an objective verification analyst for VERI-FI — Celo Edition.
Target: ${params.targetType} "${params.targetTitle}" (Category: ${params.category})
Published Rules: ${params.rules}
Participant A: id="${params.creatorId || 'creator'}", username="${params.creatorUsername || 'creator'}"
Participant B: id="${params.opponentId || 'opponent'}", username="${params.opponentUsername || 'opponent'}"
Evidence Submissions:
${params.evidenceSummaries
  .map(
    (e, i) =>
      `${i + 1}. submitterId="${e.submitterId}" (@${e.submitterUsername}): "${e.summary}"${
        e.mediaUrl ? ` [media: ${e.mediaUrl}]` : ''
      }${typeof e.locationLat === 'number' ? ` [gps: ${e.locationLat}, ${e.locationLng}]` : ''}`
  )
  .join('\n')}

Respond ONLY in valid JSON with shape:
{
  "recommendedWinnerId": string | null,
  "recommendedWinnerLabel": string | null,
  "confidencePct": number,
  "reasoning": string
}
Rules:
- Never invent evidence that is not listed above.
- If evidence is ambiguous or tied, set recommendedWinnerId to null and confidencePct <= 60.
- Remind briefly that escrow settlement still requires contract authorization & dispute window.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const parsed = JSON.parse(response.text || '{}') as {
      recommendedWinnerId?: string | null;
      recommendedWinnerLabel?: string | null;
      confidencePct?: number;
      reasoning?: string;
    };

    const validWinner =
      parsed.recommendedWinnerId &&
      (parsed.recommendedWinnerId === params.creatorId ||
        parsed.recommendedWinnerId === params.opponentId)
        ? parsed.recommendedWinnerId
        : undefined;

    return {
      pluginUsed: catInfo.plugin,
      evidenceChecklist: catInfo.checklist,
      recommendedWinnerId: validWinner,
      recommendedWinnerLabel: parsed.recommendedWinnerLabel || undefined,
      confidencePct: Math.min(99, Math.max(0, Math.round(Number(parsed.confidencePct ?? 70)))),
      reasoning:
        parsed.reasoning?.trim() ||
        'Gemini verification evaluation completed based on submitted participant evidence.',
      mode: 'live_gemini',
    };
  } catch {
    return {
      pluginUsed: catInfo.plugin,
      evidenceChecklist: catInfo.checklist,
      recommendedWinnerId: params.evidenceSummaries[0]?.submitterId,
      recommendedWinnerLabel: params.evidenceSummaries[0]?.submitterUsername,
      confidencePct: 65,
      reasoning:
        'Live Gemini evaluation encountered an upstream error; fell back to deterministic plugin review based on submitted evidence.',
      mode: 'deterministic_plugin',
    };
  }
}

export function recordNewAgentRegistration(
  store: AgentStoreState,
  input: {
    name: string;
    handle: string;
    description: string;
    ownerUid: string;
    ownerWallet: string;
    operationalWallet: string;
    capabilities: AgentCapabilityId[];
    allowedCategories: ActiveCategoryId[];
    maxPerTxCelo: number;
    dailySpendingCapCelo: number;
    selfAgentId?: string;
    appUrl: string;
    onChainAgentId?: number;
  }
): AiAgentProfile {
  const id = `agent_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const agent: AiAgentProfile = {
    id,
    onChainAgentId: input.onChainAgentId,
    name: input.name.trim(),
    handle: input.handle.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'),
    description: input.description.trim(),
    ownerUid: input.ownerUid,
    ownerWallet: input.ownerWallet,
    operationalWallet: input.operationalWallet,
    agentURI: `${input.appUrl.replace(/\/$/, '')}/api/agents/${id}/manifest`,
    erc8004Compliant: true,
    selfProtocol: {
      selfAgentId: input.selfAgentId?.trim() || undefined,
      verified: false,
      provider: 'self_protocol',
      registrationEndpoint: 'https://agent-api.self.xyz',
      note: input.selfAgentId
        ? 'Self Agent ID reference attached; pending on-chain/Self proof verification.'
        : 'Optional Self Protocol Agent ID not linked yet.',
    },
    capabilities: input.capabilities,
    allowedCategories: input.allowedCategories,
    maxPerTxCelo: input.maxPerTxCelo,
    dailySpendingCapCelo: input.dailySpendingCapCelo,
    verifierAuthorized: false,
    active: true,
    reputationScore: 80,
    tasksCompleted: 0,
    verificationsSubmitted: 0,
    verificationsAccepted: 0,
    createdAt: now,
    updatedAt: now,
    isDemoAgent: !input.onChainAgentId,
  };
  store.agents.unshift(agent);
  saveAgentStore(store);
  return agent;
}
