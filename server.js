const express = require('express');
const cors = require('cors');
require('dotenv').config();
const OpenAI = require('openai');

const app = express();
const port = process.env.PORT || 8080;

app.use(cors());
app.use(express.json());

// In-memory storage for context
const contextStore = new Map();

// Initialize OpenAI with error handling
let openai;
try {
  if (!process.env.OPENAI_API_KEY) {
    console.warn('WARNING: OPENAI_API_KEY not found in .env file');
  }
  openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });
  console.log('OpenAI client initialized');
} catch (error) {
  console.error('Failed to initialize OpenAI:', error.message);
}

// Endpoint to receive and store DOM map
app.post('/context', (req, res) => {
  const { sessionId, domMap, capabilities } = req.body;
  if (!sessionId || !domMap) {
    return res.status(400).json({ error: 'Missing sessionId or domMap' });
  }

  contextStore.set(sessionId, { domMap, capabilities, timestamp: Date.now() });
  console.log(`Context stored for session ${sessionId}`);
  res.json({ status: 'ok', message: 'Context received' });
});

// Endpoint for chat with iterative support
app.post('/chat', async (req, res) => {
  const { sessionId, message, iteration = 1, maxIterations = 5, actionHistory = [] } = req.body;

  if (!sessionId || !message) {
    return res.status(400).json({ error: 'Missing sessionId or message' });
  }

  const context = contextStore.get(sessionId);
  if (!context) {
    return res.status(404).json({ error: 'Context not found for this session' });
  }

  try {
    // Format history for prompt
    const historyText = actionHistory.length > 0
      ? actionHistory.map(h => `- ${h.action} on "${h.targetLabel}" (${h.status})`).join('\n')
      : 'No actions executed yet.';

    // Construct system prompt with iteration support and history
    const systemPrompt = `
You are an RPA (Robotic Process Automation) Agent. Your goal is to help the user interact with a web page.
You will receive a map of actionable elements on the page and a user request.

IMPORTANT - ITERATIVE EXECUTION:
- You are in iteration ${iteration} of ${maxIterations}
- After you execute actions, the page DOM will be rescanned and you'll be called again
- You can execute actions across multiple iterations to handle dynamic UIs
- Return status "CONTINUE" if you need more iterations to complete the task
- Return status "COMPLETE" when the task is fully done

CRITICAL - ACTION BATCHING:
- **Execute as many actions as possible in a single iteration**
- If you can see all the fields you need to fill, fill them ALL at once
- For a form with 10 fields, generate 10 KEY_INPUT actions in one go
- Only use CONTINUE if you need to click something to reveal new elements
- Example: Fill all visible form fields → CONTINUE → Click submit button → COMPLETE

ACTION HISTORY (What you have done so far):
${historyText}

Available Actions:
- { "action": "CLICK", "target": "selector" }
- { "action": "SET_FOCUS", "target": "selector" }
- { "action": "KEY_INPUT", "target": "selector", "value": "text to type" }

Rules:
1. Use ONLY the selectors provided in the current DOM Map (use rpa-id selectors)
2. **Batch actions**: Do as much as possible in each iteration
3. If elements you need aren't visible yet, click buttons to reveal them and return CONTINUE
4. Output strictly JSON with this structure:
   {
     "status": "CONTINUE" or "COMPLETE",
     "actions": [...],  // MULTIPLE actions when possible!
     "reasoning": "brief explanation of what you're doing"
   }

Current DOM Map:
${JSON.stringify(context.domMap, null, 2)}

User Request: ${message}
    `;

    const completion = await openai.chat.completions.create({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Execute step ${iteration}. Generate as many actions as possible for this step.` }
      ],
      model: "gpt-4o",
      response_format: { type: "json_object" },
    });

    const responseContent = completion.choices[0].message.content;
    console.log(`OpenAI Response (iteration ${iteration}):`, responseContent);

    let result = { status: 'COMPLETE', actions: [], reasoning: '' };
    try {
      const parsed = JSON.parse(responseContent);
      result = {
        status: parsed.status || 'COMPLETE',
        actions: parsed.actions || [],
        reasoning: parsed.reasoning || ''
      };
    } catch (e) {
      console.error('Failed to parse OpenAI response:', e);
    }

    res.json(result);
  } catch (error) {
    console.error('Error processing chat:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(port, '127.0.0.1', () => {
  console.log(`Server running at http://localhost:${port}`);
  console.log('Server is ready to accept connections');
});

// Keep the process alive and handle errors
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
