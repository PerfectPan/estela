import http from 'node:http'

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function sendSse(res: http.ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

interface DeclaredTool {
  readonly name?: string
  readonly input_schema?: {
    readonly properties?: Record<string, unknown>
  }
}

export interface MockAnthropicServer {
  readonly port: number
  readonly finalMarker: string
  readonly waitForStep2Start: () => Promise<void>
  readonly releaseStep2: () => void
  readonly close: () => Promise<void>
}

/**
 * Local Anthropic Messages SSE server used by `dsh.smoke.ts` (DSH-9) to drive a real multi-step
 * streaming `session/prompt` turn inside `dsh` (thinking deltas -> tool execution -> gated step 2
 * text deltas) with zero external network calls or API keys.
 */
export async function startMockAnthropicServer(sampleFile: string): Promise<MockAnthropicServer> {
  const finalMarker = 'DSH9_LIVE_STREAM_FINAL_ANSWER'
  let agentCallIndex = 0
  let step2StartedResolve!: () => void
  const step2Started = new Promise<void>(resolve => {
    step2StartedResolve = resolve
  })
  let step2GateResolve!: () => void
  const step2Gate = new Promise<void>(resolve => {
    step2GateResolve = resolve
  })

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk))
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: Record<string, unknown> = {}
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      body = {}
    }

    if (req.method === 'GET' && req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'deepseek-flash', display_name: 'DeepSeek-V4.1-Flash' }] }))
      return
    }

    const tools = Array.isArray(body.tools) ? (body.tools as DeclaredTool[]) : []
    const model = typeof body.model === 'string' ? body.model : 'deepseek-flash'

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })

    // Non-tool calls (such as background title generation) settle immediately.
    if (tools.length === 0) {
      sendSse(res, 'message_start', {
        type: 'message_start',
        message: {
          id: 'msg-aux',
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          usage: { input_tokens: 16, output_tokens: 1 },
        },
      })
      sendSse(res, 'content_block_start', {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' },
      })
      sendSse(res, 'content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Live stream smoke' },
      })
      sendSse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 })
      sendSse(res, 'message_delta', {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 4 },
      })
      sendSse(res, 'message_stop', { type: 'message_stop' })
      res.end()
      return
    }

    agentCallIndex += 1
    if (agentCallIndex === 1) {
      const readTool =
        tools.find(tool => tool.name === 'read_file')
        ?? tools.find(tool => tool.name === 'fs_read')
        ?? tools.find(tool => tool.name === 'read')
        ?? tools.find(tool => /read/i.test(tool.name ?? '') && !/edit|write/i.test(tool.name ?? ''))
      const toolName = readTool?.name
      const propKeys = Object.keys(readTool?.input_schema?.properties ?? {})
      const pathKey = propKeys.find(key => /path|file/i.test(key)) ?? 'path'

      sendSse(res, 'message_start', {
        type: 'message_start',
        message: {
          id: 'msg-step-1',
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          usage: { input_tokens: 320, output_tokens: 1 },
        },
      })

      sendSse(res, 'content_block_start', {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '' },
      })
      for (const piece of ['Inspecting ', 'workspace ', 'file ', 'for ', 'live ', 'stream ', 'check.']) {
        await sleep(80)
        sendSse(res, 'content_block_delta', {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: piece },
        })
      }
      sendSse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 })

      if (toolName) {
        sendSse(res, 'content_block_start', {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: 'toolu_dsh9_1', name: toolName, input: {} },
        })
        await sleep(60)
        sendSse(res, 'content_block_delta', {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ [pathKey]: sampleFile }) },
        })
        sendSse(res, 'content_block_stop', { type: 'content_block_stop', index: 1 })
        sendSse(res, 'message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'tool_use', stop_sequence: null },
          usage: { output_tokens: 45 },
        })
      } else {
        sendSse(res, 'content_block_start', {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'text', text: '' },
        })
        sendSse(res, 'content_block_delta', {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'text_delta', text: 'Step 1 complete.' },
        })
        sendSse(res, 'content_block_stop', { type: 'content_block_stop', index: 1 })
        sendSse(res, 'message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 18 },
        })
      }
      sendSse(res, 'message_stop', { type: 'message_stop' })
      res.end()
      return
    }

    // Hold step 2 open until the test observes the mid-turn live update while `running === true`.
    step2StartedResolve()
    sendSse(res, 'message_start', {
      type: 'message_start',
      message: {
        id: 'msg-step-2',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        usage: { input_tokens: 480, output_tokens: 1 },
      },
    })
    sendSse(res, 'content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    })
    await step2Gate
    for (const chunk of [`${finalMarker}: `, 'real ', 'dsh ', 'streaming ', 'verified!']) {
      await sleep(80)
      sendSse(res, 'content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: chunk },
      })
    }
    sendSse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 })
    sendSse(res, 'message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 68 },
    })
    sendSse(res, 'message_stop', { type: 'message_stop' })
    res.end()
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('failed to bind mock Anthropic server')
  }
  return {
    port: address.port,
    finalMarker,
    waitForStep2Start: () => step2Started,
    releaseStep2: () => step2GateResolve(),
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
