import type { ChatMessage, DocumentMeta, LlmProfile } from '@/types';

export const mockDocuments: DocumentMeta[] = [
  {
    id: 'anygrasp',
    name: 'AnyGrasp.pdf',
    title: 'AnyGrasp: Robust and Efficient Grasp Perception in Spatial and Temporal Domains',
    authors: 'Hao-Shu Fang, Chenxi Wang, et al.',
    pages: 16,
    sizeBytes: 6_291_456,
    createdAt: '2026-05-27T10:11:00Z',
    lastPage: 1,
  },
  {
    id: 'nerf',
    name: 'NeRF.pdf',
    title: 'NeRF: Representing Scenes as Neural Radiance Fields for View Synthesis',
    authors: 'Ben Mildenhall et al.',
    pages: 25,
    sizeBytes: 4_298_211,
    createdAt: '2026-05-22T08:32:00Z',
    lastPage: 7,
  },
  {
    id: 'sam2',
    name: 'SAM2.pdf',
    title: 'SAM 2: Segment Anything in Images and Videos',
    authors: 'Nikhila Ravi et al.',
    pages: 32,
    sizeBytes: 8_924_512,
    createdAt: '2026-05-12T19:00:00Z',
    lastPage: 12,
  },
];

export const mockChat: ChatMessage[] = [
  {
    id: 'm1',
    role: 'user',
    content:
      'Briefly summarize the key contribution of this paper, and explain what makes AnyGrasp different from prior 6-DoF grasp methods.',
    createdAt: Date.now() - 60_000 * 8,
    contextMode: 'page',
    pageRef: 1,
    status: 'done',
  },
  {
    id: 'm2',
    role: 'assistant',
    content: `**Main contribution.** AnyGrasp proposes a *spatially and temporally unified* grasp perception framework using a parallel-jaw gripper. From a single RGB-D observation it produces:

1. **Accurate, dense, 7-DoF grasp poses** across the whole scene (not just object-centric);
2. **Object-aware predictions** that explicitly model the center-of-mass and obstacle occupancy;
3. **Cross-frame correspondence** so grasps remain stable across time, even with dynamic motion.

**How it differs from prior 6-DoF methods**

| Aspect | Prior work (e.g. GraspNet-1B) | AnyGrasp |
|---|---|---|
| Pose DoF | 6 | **7 (adds opening width)** |
| Scope | object-centric | whole-scene |
| Temporal | per-frame | cross-frame association |
| CoM awareness | none | explicit |

The 7th DoF — gripper opening width — is what gives the model its name. Formally the grasp is parameterized as

$$g = \\{(t,R,w)\\;|\\; t \\in \\mathbb{R}^3,\\; R \\in SO(3),\\; w \\in [w_{\\min}, w_{\\max}]\\}.$$

The training signal uses a *dense supervision* loss

$$\\mathcal{L} = \\sum_{i} \\mathcal{L}_{\\text{cls}}(p_i) + \\lambda \\mathcal{L}_{\\text{reg}}(\\hat g_i, g_i^*),$$

with $\\lambda$ scheduled to weight regression after classification stabilizes.

A code-level sketch of how a temporal association step would look in PyTorch:

\`\`\`python
def associate(prev_grasps, curr_grasps, threshold=0.05):
    # prev_grasps: (N, 7), curr_grasps: (M, 7)
    pairwise = torch.cdist(prev_grasps[:, :3], curr_grasps[:, :3])
    matches = pairwise.argmin(dim=1)
    valid = pairwise.min(dim=1).values < threshold
    return matches[valid], valid
\`\`\`

Anything specific you want me to go deeper on — the dense supervision design, the temporal module, or the 1-billion grasp dataset?`,
    createdAt: Date.now() - 60_000 * 7,
    status: 'done',
  },
  {
    id: 'm3',
    role: 'user',
    content: 'What does Equation (3) on page 4 actually mean?',
    createdAt: Date.now() - 60_000 * 2,
    contextMode: 'selection',
    selectionRef:
      'L_cls = -\\sum_i [y_i log(p_i) + (1 - y_i) log(1 - p_i)] ; L_reg = ||\\hat g_i - g_i^*||_2^2',
    pageRef: 4,
    status: 'done',
  },
  {
    id: 'm4',
    role: 'assistant',
    content: `Equation (3) is the per-anchor grasp loss. It has two pieces:

- $\\mathcal{L}_{\\text{cls}}$ is a standard **binary cross-entropy** over each anchor location, asking "is there a graspable point here?".
- $\\mathcal{L}_{\\text{reg}}$ is an **L2 regression** of the 7-DoF grasp offset *relative to the anchor*, but only computed on positive anchors (\`y_i = 1\`).

So the meaning is: classify whether each anchor is a grasp center, and for those that are, regress the precise pose and width. The trick is that the dense anchor grid makes this loss act like a **scene-wide supervision signal**, which is why they report a 93.3% mean picks-per-hour on novel scenes.`,
    createdAt: Date.now() - 60_000 * 1.5,
    status: 'done',
  },
];

export const mockProfiles: LlmProfile[] = [
  {
    id: 'p1',
    name: 'OpenAI GPT-4o',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-************************',
    model: 'gpt-4o',
    temperature: 0.3,
  },
  {
    id: 'p2',
    name: 'DeepSeek V3',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-************************',
    model: 'deepseek-chat',
    temperature: 0.3,
  },
  {
    id: 'p3',
    name: 'Local Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: 'ollama',
    model: 'qwen2.5:14b',
    temperature: 0.4,
  },
];

export const llmPresets: Array<Partial<LlmProfile> & { name: string }> = [
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  { name: 'Together', baseUrl: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
  { name: 'Ollama (local)', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama', model: 'qwen2.5:14b' },
];
