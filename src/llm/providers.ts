export type ProviderProtocol = 'openai_compat' | 'anthropic' | 'gemini' | 'mock';

export interface LlmProviderPreset {
  id: string;
  vendorName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  defaultModel: string;
  apiKeyEnv: string;
  modelEnv?: string;
  baseUrlEnv?: string;
}

export interface LlmChatRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface LlmChatResponse {
  providerId: string;
  vendorName: string;
  model: string;
  content: string;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
}

/**
 * 10 global independent LLM vendors aligned with SchGuard-AI competition registration.
 */
export const PROVIDER_PRESETS: Record<string, LlmProviderPreset> = {
  deepseek: {
    id: 'deepseek',
    vendorName: 'DeepSeek',
    protocol: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    modelEnv: 'DEEPSEEK_MODEL',
    baseUrlEnv: 'DEEPSEEK_BASE_URL'
  },
  qwen: {
    id: 'qwen',
    vendorName: 'Alibaba Qwen (通义千问)',
    protocol: 'openai_compat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    defaultModel: 'qwen-plus',
    apiKeyEnv: 'DASHSCOPE_API_KEY',
    modelEnv: 'QWEN_MODEL',
    baseUrlEnv: 'QWEN_BASE_URL'
  },
  glm: {
    id: 'glm',
    vendorName: 'Zhipu GLM (智谱)',
    protocol: 'openai_compat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    defaultModel: 'glm-4-plus',
    apiKeyEnv: 'ZHIPU_API_KEY',
    modelEnv: 'GLM_MODEL',
    baseUrlEnv: 'GLM_BASE_URL'
  },
  kimi: {
    id: 'kimi',
    vendorName: 'Moonshot Kimi (月之暗面)',
    protocol: 'openai_compat',
    baseUrl: 'https://api.moonshot.cn/v1/chat/completions',
    defaultModel: 'moonshot-v1-32k',
    apiKeyEnv: 'MOONSHOT_API_KEY',
    modelEnv: 'KIMI_MODEL',
    baseUrlEnv: 'KIMI_BASE_URL'
  },
  doubao: {
    id: 'doubao',
    vendorName: 'ByteDance Doubao (火山豆包)',
    protocol: 'openai_compat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    apiKeyEnv: 'ARK_API_KEY',
    modelEnv: 'DOUBAO_MODEL',
    baseUrlEnv: 'DOUBAO_BASE_URL'
  },
  minimax: {
    id: 'minimax',
    vendorName: 'MiniMax',
    protocol: 'openai_compat',
    baseUrl: 'https://api.minimaxi.com/v1/chat/completions',
    defaultModel: 'MiniMax-Text-01',
    apiKeyEnv: 'MINIMAX_API_KEY',
    modelEnv: 'MINIMAX_MODEL',
    baseUrlEnv: 'MINIMAX_BASE_URL'
  },
  gemini: {
    id: 'gemini',
    vendorName: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    apiKeyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    baseUrlEnv: 'GEMINI_BASE_URL'
  },
  claude: {
    id: 'claude',
    vendorName: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    modelEnv: 'CLAUDE_MODEL',
    baseUrlEnv: 'ANTHROPIC_BASE_URL'
  },
  openai: {
    id: 'openai',
    vendorName: 'OpenAI',
    protocol: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4.1-mini',
    apiKeyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL',
    baseUrlEnv: 'OPENAI_BASE_URL'
  },
  mistral: {
    id: 'mistral',
    vendorName: 'Mistral AI',
    protocol: 'openai_compat',
    baseUrl: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'mistral-large-latest',
    apiKeyEnv: 'MISTRAL_API_KEY',
    modelEnv: 'MISTRAL_MODEL',
    baseUrlEnv: 'MISTRAL_BASE_URL'
  },
  mock: {
    id: 'mock',
    vendorName: 'Offline Mock Evaluator',
    protocol: 'mock',
    baseUrl: 'mock://local',
    defaultModel: 'schguard-mock-v1',
    apiKeyEnv: 'MOCK_API_KEY'
  }
};

export interface ResolvedProviderConfig {
  preset: LlmProviderPreset;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export function listConfiguredProviders(env: NodeJS.ProcessEnv = process.env): ResolvedProviderConfig[] {
  const configured: ResolvedProviderConfig[] = [];
  for (const preset of Object.values(PROVIDER_PRESETS)) {
    if (preset.id === 'mock') continue;
    const apiKey = env[preset.apiKeyEnv]?.trim();
    if (!apiKey) continue;
    configured.push({
      preset,
      apiKey,
      model: (preset.modelEnv && env[preset.modelEnv]?.trim()) || preset.defaultModel,
      baseUrl: (preset.baseUrlEnv && env[preset.baseUrlEnv]?.trim()) || preset.baseUrl
    });
  }
  return configured;
}

export function resolveProvider(
  providerId: string,
  overrides?: { apiKey?: string; model?: string; baseUrl?: string },
  env: NodeJS.ProcessEnv = process.env
): ResolvedProviderConfig {
  const key = providerId.toLowerCase();
  const preset = PROVIDER_PRESETS[key];
  if (!preset) {
    const valid = Object.keys(PROVIDER_PRESETS).join(', ');
    throw new Error(`未知模型厂商 "${providerId}"。支持列表: ${valid}`);
  }
  const apiKey = overrides?.apiKey || env[preset.apiKeyEnv]?.trim() || (preset.protocol === 'mock' ? 'mock-key' : '');
  if (!apiKey) {
    throw new Error(`厂商 ${preset.vendorName} 缺少 API Key，请设置环境变量 ${preset.apiKeyEnv} 或传入 --api-key`);
  }
  return {
    preset,
    apiKey,
    model: overrides?.model || (preset.modelEnv && env[preset.modelEnv]?.trim()) || preset.defaultModel,
    baseUrl: overrides?.baseUrl || (preset.baseUrlEnv && env[preset.baseUrlEnv]?.trim()) || preset.baseUrl
  };
}

export async function callLlmProvider(
  config: ResolvedProviderConfig,
  req: LlmChatRequest
): Promise<LlmChatResponse> {
  const started = Date.now();
  const timeoutMs = req.timeoutMs ?? 60000;

  if (config.preset.protocol === 'mock') {
    const mockFindings: Array<Record<string, unknown>> = [];
    // Parse structured payload embedded in userPrompt so mock inspects actual netlist nets, not spec card prose
    const jsonStart = req.userPrompt.indexOf('{');
    let netNamesText = '';
    let partNamesText = '';
    if (jsonStart >= 0) {
      try {
        const parsed = JSON.parse(req.userPrompt.slice(jsonStart)) as {
          slices?: Array<{ components?: Array<{ partName?: string }>; nets?: Array<{ name?: string; pins?: string[] }> }>;
        };
        for (const s of parsed.slices || []) {
          for (const c of s.components || []) partNamesText += ` ${c.partName || ''}`;
          for (const n of s.nets || []) netNamesText += ` ${n.name || ''} ${(n.pins || []).join(' ')}`;
        }
      } catch {
        partNamesText = req.userPrompt;
      }
    }

    if (/TP4056/i.test(partNamesText) && !/\bEP\b/i.test(netNamesText)) {
      mockFindings.push({
        ruleId: 'LLM-THERMAL-EP-CHECK',
        domain: 'component_margin',
        severity: 'warning',
        title: 'TP4056 底部散热焊盘 (EP) 未在网表中显式接地',
        designators: ['U1'],
        nets: ['GND'],
        evidence: '根据 TP4056 规格卡，线性充电功耗较大，底部 EP 焊盘必须可靠接地并打散热过孔，否则芯片易触发热折返导致充电电流骤降。',
        recommendation: '确认 U1 的 Pin 9 (EP) 已连接至 GND 大铜皮。',
        autoFixable: false
      });
    }
    if (/STM32F103/i.test(partNamesText) && !/BOOT0/i.test(netNamesText)) {
      mockFindings.push({
        ruleId: 'LLM-MCU-BOOT0-CHECK',
        domain: 'mcu_minimal_system',
        severity: 'warning',
        title: 'STM32F103 最小系统未检测到 BOOT0 下拉网络',
        designators: ['U1'],
        nets: ['BOOT0'],
        evidence: '根据 STM32F103 规格卡，BOOT0 悬空易受干扰导致上电误进入系统 Bootloader 而无法运行主闪存固件。',
        recommendation: '将 BOOT0 经 10kΩ 电阻下拉至 GND。',
        autoFixable: true
      });
    }
    return {
      providerId: config.preset.id,
      vendorName: config.preset.vendorName,
      model: config.model,
      content: JSON.stringify({ findings: mockFindings }),
      durationMs: Date.now() - started,
      promptTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
      completionTokens: 120
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.preset.protocol === 'openai_compat') {
      const resp = await fetch(config.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          model: config.model,
          temperature: req.temperature ?? 0.1,
          max_tokens: req.maxTokens ?? 2048,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt }
          ]
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
      }
      const data = (await resp.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        providerId: config.preset.id,
        vendorName: config.preset.vendorName,
        model: data.model || config.model,
        content: data.choices?.[0]?.message?.content || '',
        durationMs: Date.now() - started,
        promptTokens: data.usage?.prompt_tokens,
        completionTokens: data.usage?.completion_tokens
      };
    }

    if (config.preset.protocol === 'anthropic') {
      const resp = await fetch(config.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: req.maxTokens ?? 2048,
          temperature: req.temperature ?? 0.1,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }]
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
      }
      const data = (await resp.json()) as {
        model?: string;
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = (data.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text || '')
        .join('\n');
      return {
        providerId: config.preset.id,
        vendorName: config.preset.vendorName,
        model: data.model || config.model,
        content: text,
        durationMs: Date.now() - started,
        promptTokens: data.usage?.input_tokens,
        completionTokens: data.usage?.output_tokens
      };
    }

    if (config.preset.protocol === 'gemini') {
      const url = `${config.baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
          generationConfig: {
            temperature: req.temperature ?? 0.1,
            maxOutputTokens: req.maxTokens ?? 2048,
            responseMimeType: 'application/json'
          }
        }),
        signal: controller.signal
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
      }
      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
      return {
        providerId: config.preset.id,
        vendorName: config.preset.vendorName,
        model: config.model,
        content: text,
        durationMs: Date.now() - started,
        promptTokens: data.usageMetadata?.promptTokenCount,
        completionTokens: data.usageMetadata?.candidatesTokenCount
      };
    }

    throw new Error(`Unsupported protocol: ${config.preset.protocol}`);
  } finally {
    clearTimeout(timer);
  }
}
