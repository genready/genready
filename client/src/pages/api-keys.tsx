import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { ownText } from '@shared/planSentences';
import { AuthGuard } from '@/components/auth-guard';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ProfileLayout } from '@/components/profile-layout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Key,
  Plus,
  Copy,
  Check,
  Trash2,
  AlertTriangle,
  Clock,
  Shield,
  Webhook,
  Send,
  Eye,
  Settings,
  XCircle,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  BarChart3,
} from 'lucide-react';
import { Link } from 'wouter';
import { Switch } from '@/components/ui/switch';
import { ApiKeyScopes } from '@/components/api-key-scopes';
import { ApiKeyScopeList } from '@/components/api-key-scope-list';
import { ApiKeySiteLimit } from '@/components/api-key-site-limit';
import { useDomainsList } from '@/hooks/use-domains';
import { getPlanLabel } from '@shared/plans';
import { selfHost } from '@/lib/self-host';
import { DEFAULT_SCOPE_IDS } from '@shared/apiScopes';
import { apiCreditMeter } from '@/lib/api-credit-meter';
import { DEFAULT_DIALOG_WEBHOOK_EVENTS } from '@shared/webhookEvents';
import { WebhookEventPicker } from '@/components/webhook-events';
import { BASE_URL } from '@shared/pageMeta';
import { CloudOnly } from '@/components/cloud-only';

interface ApiKeyItem {
  id: string;
  keyPrefix: string;
  name: string;
  scopes: string[];
  domainId?: string | null;
  lastUsedAt: string | null;
  lastIp: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface ApiKeysResponse {
  keys: ApiKeyItem[];
}

interface CreateKeyResponse {
  id: string;
  key: string;
  keyPrefix: string;
  name: string;
  scopes: string[];
  createdAt: string;
}

interface WebhookItem {
  id: string;
  apiKeyId: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  failCount: number;
  lastDeliveryAt: string | null;
  lastDeliveryStatus: number | null;
  createdAt: string;
  updatedAt: string;
}

interface WebhooksResponse {
  data: { webhooks: WebhookItem[] };
}

interface UsageData {
  plan?: string;
  periodStart: string;
  periodEnd: string;
  apiCredits?: { used: number; limit: number | null; isUnlimited: boolean };
}

interface DailyUsageData {
  data: {
    days: Array<{ date: string; apiCalls: number; reports: number }>;
  };
}

interface RotateKeyResponse {
  newKey: {
    id: string;
    key: string;
    keyPrefix: string;
    name: string;
    scopes: string[];
    createdAt: string;
  };
  oldKeyExpiresAt: string;
  message: string;
}

interface WebhookDeliveryItem {
  id: number;
  event: string;
  reportId: string | null;
  statusCode: number | null;
  responseBody: string | null;
  attempt: number;
  durationMs: number | null;
  deliveredAt: string;
}

interface WebhookTestResult {
  data: {
    success: boolean;
    statusCode: number | null;
    durationMs: number;
    responseBody: string | null;
  };
}

export default function ApiKeysPage() {
  return (
    <AuthGuard>
      <ApiKeysContent />
    </AuthGuard>
  );
}

function ApiKeysContent() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  // Scopes beyond the defaults. Kept separate so a key created without
  // touching this control sends no `scopes` at all and takes the server's
  // defaults, exactly as before.
  // The full grant, not just the extras: the dialog now shows every scope
  // and seeds the ones a key used to get silently.
  const [scopeSelection, setScopeSelection] = useState<string[]>([...DEFAULT_SCOPE_IDS]);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [createdScopes, setCreatedScopes] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  // '' means no site limit.
  const [siteId, setSiteId] = useState('');
  const { data: domainsData } = useDomainsList();
  const sites = domainsData?.domains ?? [];

  const { data, isLoading } = useQuery<ApiKeysResponse>({
    queryKey: ['/api/keys'],
  });

  const createMutation = useMutation({
    mutationFn: async ({
      name,
      scopes,
      domainId,
    }: {
      name: string;
      scopes: string[];
      domainId?: string;
    }) => {
      // Send exactly what was ticked. Omitting scopes makes the server fall
      // back to its defaults, which would silently re-grant anything unticked.
      // With a site chosen the server fixes the scopes itself.
      const body = domainId ? { name, domainId } : { name, scopes };
      const res = await apiRequest('/api/keys', 'POST', body);
      return (await res.json()) as CreateKeyResponse;
    },
    onSuccess: (data) => {
      setCreatedKey(data.key);
      setCreatedScopes(data.scopes ?? []);
      setNewKeyName('');
      setScopeSelection([...DEFAULT_SCOPE_IDS]);
      setSiteId('');
      queryClient.invalidateQueries({ queryKey: ['/api/keys'] });
      toast({ title: 'API key created', description: "Copy it now - it won't be shown again." });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (keyId: string) => {
      await apiRequest(`/api/keys/${keyId}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/keys'] });
      toast({ title: 'API key revoked' });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const handleCreate = () => {
    if (!newKeyName.trim() || (!siteId && scopeSelection.length === 0)) return;
    createMutation.mutate({
      name: newKeyName.trim(),
      scopes: scopeSelection,
      domainId: siteId || undefined,
    });
  };

  const handleCopy = async () => {
    if (!createdKey) return;
    await navigator.clipboard.writeText(createdKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDialogClose = (open: boolean) => {
    if (!open) {
      setCreatedKey(null);
      setNewKeyName('');
      setCopied(false);
      setCreatedScopes([]);
      setSiteId('');
    }
    setCreateDialogOpen(open);
  };

  // Usage data
  const { data: usageData } = useQuery<UsageData>({
    queryKey: ['/api/usage'],
  });

  const { data: dailyUsage } = useQuery<DailyUsageData>({
    queryKey: ['/api/keys/usage/daily'],
    queryFn: async () => {
      const res = await apiRequest('/api/keys/usage/daily', 'GET');
      return res.json();
    },
  });

  // Key rotation
  const [rotatedKey, setRotatedKey] = useState<RotateKeyResponse | null>(null);
  const [rotatedKeyCopied, setRotatedKeyCopied] = useState(false);
  const [rotateDialogOpen, setRotateDialogOpen] = useState(false);

  const rotateMutation = useMutation({
    mutationFn: async (keyId: string) => {
      const res = await apiRequest(`/api/keys/${keyId}/rotate`, 'POST');
      return (await res.json()) as RotateKeyResponse;
    },
    onSuccess: (data) => {
      setRotatedKey(data);
      setRotateDialogOpen(true);
      queryClient.invalidateQueries({ queryKey: ['/api/keys'] });
      toast({
        title: 'Key rotated',
        description: 'Copy your new key - old key expires in 24 hours.',
      });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const handleCopyRotatedKey = async () => {
    if (!rotatedKey) return;
    await navigator.clipboard.writeText(rotatedKey.newKey.key);
    setRotatedKeyCopied(true);
    setTimeout(() => setRotatedKeyCopied(false), 2000);
  };

  const keys = data?.keys ?? [];
  const activeKeys = keys.filter((k) => !k.revokedAt);
  const revokedKeys = keys.filter((k) => k.revokedAt);

  // API credits, not the top-level daily web-scan fields of /api/usage.
  const credits = apiCreditMeter(usageData);
  const usagePercent = credits?.percent ?? 0;
  const daysRemaining = usageData
    ? Math.max(
        0,
        Math.ceil((new Date(usageData.periodEnd + 'T23:59:59Z').getTime() - Date.now()) / 86400000),
      )
    : 0;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <main>
        <ProfileLayout>
          <div className="mb-6">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                  <Key className="h-6 w-6" />
                  API Keys
                </h1>
                <p className="text-slate-600 mt-1">
                  Manage API keys for programmatic access to GenReady.
                </p>
              </div>

              <Dialog open={createDialogOpen} onOpenChange={handleDialogClose}>
                <DialogTrigger asChild>
                  <Button disabled={activeKeys.length >= 5}>
                    <Plus className="h-4 w-4 mr-2" />
                    Create API Key
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  {createdKey ? (
                    <>
                      <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                          <AlertTriangle className="h-5 w-5 text-amber-500" />
                          Copy Your API Key
                        </DialogTitle>
                        <DialogDescription>
                          This key will only be shown once. Copy it now and store it securely.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-4">
                        <div className="relative">
                          <Input
                            readOnly
                            value={createdKey}
                            className="pr-10 font-mono text-sm bg-slate-50"
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
                            onClick={handleCopy}
                            aria-label={copied ? 'API key copied' : 'Copy API key'}
                            title="Copy API key"
                          >
                            {copied ? (
                              <Check className="h-4 w-4 text-green-500" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </Button>
                        </div>
                        <div>
                          <p className="text-xs font-medium text-slate-600 mb-1.5">This key can:</p>
                          <ApiKeyScopeList scopes={createdScopes} />
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
                          <strong>Warning:</strong> This key won't be shown again. Make sure to copy
                          and store it in a secure location.
                        </div>
                      </div>
                      <DialogFooter>
                        <Button onClick={() => handleDialogClose(false)}>Done</Button>
                      </DialogFooter>
                    </>
                  ) : (
                    <>
                      <DialogHeader>
                        <DialogTitle>Create New API Key</DialogTitle>
                        <DialogDescription>
                          Give your API key a descriptive name so you can identify it later.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-4">
                        <div>
                          <Label htmlFor="key-name">Key Name</Label>
                          <Input
                            id="key-name"
                            placeholder="e.g. Production Server, CI/CD Pipeline"
                            value={newKeyName}
                            onChange={(e) => setNewKeyName(e.target.value)}
                            maxLength={100}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCreate();
                            }}
                          />
                        </div>
                        <ApiKeySiteLimit sites={sites} siteId={siteId} onSiteChange={setSiteId}>
                          <ApiKeyScopes
                            selected={scopeSelection}
                            onToggle={(id, next) =>
                              setScopeSelection((prev) =>
                                next ? [...prev, id] : prev.filter((s) => s !== id),
                              )
                            }
                          />
                        </ApiKeySiteLimit>
                      </div>
                      <DialogFooter>
                        <Button variant="outline" onClick={() => handleDialogClose(false)}>
                          Cancel
                        </Button>
                        <Button
                          onClick={handleCreate}
                          disabled={
                            !newKeyName.trim() ||
                            (!siteId && scopeSelection.length === 0) ||
                            createMutation.isPending
                          }
                        >
                          {createMutation.isPending ? 'Creating...' : 'Create Key'}
                        </Button>
                      </DialogFooter>
                    </>
                  )}
                </DialogContent>
              </Dialog>
            </div>
          </div>

          {/* Usage Alerts */}
          <CloudOnly>
            {credits && !credits.isUnlimited && usagePercent >= 100 && (
              <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800 mb-4 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                <span>
                  Monthly API credit limit reached. API requests will return 402.{' '}
                  <Link href="/pricing" className="underline font-medium">
                    Upgrade your plan
                  </Link>
                </span>
              </div>
            )}
            {credits && !credits.isUnlimited && usagePercent >= 80 && usagePercent < 100 && (
              <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800 mb-4 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                <span>
                  You've used {usagePercent}% of your monthly API credits. Consider{' '}
                  <Link href="/pricing" className="underline font-medium">
                    upgrading
                  </Link>
                  .
                </span>
              </div>
            )}
          </CloudOnly>

          {/* Usage Overview */}
          {usageData && (
            <Card className="mb-6">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <BarChart3 className="h-5 w-5" />
                    Usage Overview
                  </CardTitle>
                  <CloudOnly>
                    <Badge variant="outline" className="text-xs">
                      {getPlanLabel(usageData.plan)} plan
                    </Badge>
                  </CloudOnly>
                </div>
                <CardDescription>
                  {selfHost() ? 'This month' : `${daysRemaining} days remaining in billing period`}{' '}
                  ({usageData.periodStart} – {usageData.periodEnd})
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* API Credits progress bar */}
                <div>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="text-slate-600">{ownText('API Credits', 'API calls')}</span>
                    <span className="font-medium">
                      {credits
                        ? `${credits.used.toLocaleString()} / ${credits.isUnlimited ? '∞' : (credits.limit ?? 0).toLocaleString()}`
                        : '-'}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        usagePercent >= 100
                          ? 'bg-red-500'
                          : usagePercent >= 80
                            ? 'bg-amber-500'
                            : 'bg-blue-500'
                      }`}
                      style={{ width: `${Math.min(100, usagePercent)}%` }}
                    />
                  </div>
                </div>
                {/* Usage Chart */}
                {dailyUsage?.data?.days && dailyUsage.data.days.length > 0 && (
                  <div className="pt-4 border-t">
                    <p className="text-sm font-medium text-slate-700 mb-3">Daily API Usage</p>
                    <UsageChart days={dailyUsage.data.days} />
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeKeys.length >= 5 && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800 mb-4">
              You've reached the maximum of 5 active API keys. Revoke an existing key to create a
              new one.
            </div>
          )}

          {/* Rotated key dialog */}
          <Dialog
            open={rotateDialogOpen}
            onOpenChange={(open) => {
              if (!open) {
                setRotatedKey(null);
                setRotatedKeyCopied(false);
              }
              setRotateDialogOpen(open);
            }}
          >
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                  Key Rotated Successfully
                </DialogTitle>
                <DialogDescription>
                  Copy your new API key now - it won't be shown again.
                </DialogDescription>
              </DialogHeader>
              {rotatedKey && (
                <div className="space-y-4">
                  <div className="relative">
                    <Input
                      readOnly
                      value={rotatedKey.newKey.key}
                      className="pr-10 font-mono text-sm bg-slate-50"
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
                      onClick={handleCopyRotatedKey}
                      aria-label={rotatedKeyCopied ? 'New API key copied' : 'Copy new API key'}
                      title="Copy new API key"
                    >
                      {rotatedKeyCopied ? (
                        <Check className="h-4 w-4 text-green-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
                    <strong>Warning:</strong> {rotatedKey.message}
                  </div>
                </div>
              )}
              <DialogFooter>
                <Button
                  onClick={() => {
                    setRotateDialogOpen(false);
                    setRotatedKey(null);
                  }}
                >
                  Done
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {isLoading ? (
            <Card>
              <CardContent className="py-8 text-center text-slate-500">
                Loading API keys...
              </CardContent>
            </Card>
          ) : keys.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <Key className="h-12 w-12 mx-auto text-slate-300 mb-4" />
                <p className="text-slate-600 font-medium mb-1">No API keys yet</p>
                <p className="text-sm text-slate-500">
                  Create an API key to start using the GenReady API programmatically.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {activeKeys.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Active Keys</CardTitle>
                    <CardDescription>{activeKeys.length} of 5 keys active</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {activeKeys.map((key) => (
                      <KeyRow
                        key={key.id}
                        apiKey={key}
                        siteHostname={sites.find((d) => d.id === key.domainId)?.hostname}
                        onRevoke={revokeMutation.mutate}
                        onRotate={rotateMutation.mutate}
                        isRotating={rotateMutation.isPending}
                      />
                    ))}
                  </CardContent>
                </Card>
              )}

              {revokedKeys.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg text-slate-500">Revoked Keys</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {revokedKeys.map((key) => (
                      <KeyRow
                        key={key.id}
                        apiKey={key}
                        siteHostname={sites.find((d) => d.id === key.domainId)?.hostname}
                        onRevoke={revokeMutation.mutate}
                        onRotate={rotateMutation.mutate}
                        isRotating={false}
                      />
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Shield className="h-5 w-5" />
                API Usage
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-slate-600 space-y-2">
              <p>
                Use your API key by including it in the{' '}
                <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs font-mono">
                  Authorization
                </code>{' '}
                header:
              </p>
              <pre className="bg-slate-900 text-slate-100 p-3 rounded-md text-xs overflow-x-auto">
                {`curl -H "Authorization: Bearer gr_live_..." \\
  ${BASE_URL}/api/v1/analyze`}
              </pre>
            </CardContent>
          </Card>

          {activeKeys.length > 0 && <WebhooksSection apiKeys={activeKeys} />}
        </ProfileLayout>
      </main>
      <Footer />
    </div>
  );
}

function WebhooksSection({ apiKeys }: { apiKeys: ApiKeyItem[] }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [configDialogOpen, setConfigDialogOpen] = useState(false);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEvents, setWebhookEvents] = useState<string[]>([...DEFAULT_DIALOG_WEBHOOK_EVENTS]);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [deliveryLogId, setDeliveryLogId] = useState<string | null>(null);

  const { data: webhooksData } = useQuery<{ webhooks: WebhookItem[] }>({
    queryKey: ['/api/webhooks'],
  });

  const { data: deliveriesData } = useQuery<{
    deliveries: WebhookDeliveryItem[];
    total: number;
  }>({
    queryKey: ['/api/webhooks', deliveryLogId, 'deliveries'],
    enabled: !!deliveryLogId,
    queryFn: async () => {
      const res = await apiRequest(`/api/webhooks/${deliveryLogId}/deliveries?limit=10`, 'GET');
      return res.json();
    },
  });

  const webhooks = webhooksData?.webhooks ?? [];
  const webhookByKeyId = new Map(webhooks.map((w) => [w.apiKeyId, w]));

  const createMutation = useMutation({
    mutationFn: async ({
      apiKeyId,
      url,
      events,
    }: {
      apiKeyId: string;
      url: string;
      events: string[];
    }) => {
      const res = await apiRequest('/api/webhooks', 'POST', { apiKeyId, url, events });
      return res.json();
    },
    onSuccess: (data) => {
      setCreatedSecret(data.secret);
      queryClient.invalidateQueries({ queryKey: ['/api/webhooks'] });
      toast({
        title: 'Webhook created',
        description: "Copy the signing secret - it won't be shown again.",
      });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const res = await apiRequest(`/api/webhooks/${id}`, 'PATCH', { active });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/webhooks'] });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest(`/api/webhooks/${id}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/webhooks'] });
      toast({ title: 'Webhook deleted' });
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest(`/api/webhooks/${id}/test`, 'POST');
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        toast({
          title: 'Test successful',
          description: `Status ${data.statusCode} in ${data.durationMs}ms`,
        });
      } else {
        toast({
          title: 'Test failed',
          description: `Status ${data.statusCode || 'N/A'} - ${data.responseBody?.slice(0, 100) || 'No response'}`,
          variant: 'destructive',
        });
      }
    },
    onError: (err: Error) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const handleCreate = () => {
    if (!selectedKeyId || !webhookUrl.trim() || webhookEvents.length === 0) return;
    createMutation.mutate({
      apiKeyId: selectedKeyId,
      url: webhookUrl.trim(),
      events: webhookEvents,
    });
  };

  const handleCopySecret = async () => {
    if (!createdSecret) return;
    await navigator.clipboard.writeText(createdSecret);
    setSecretCopied(true);
    setTimeout(() => setSecretCopied(false), 2000);
  };

  const handleCloseConfigDialog = (open: boolean) => {
    if (!open) {
      setCreatedSecret(null);
      setWebhookUrl('');
      setWebhookEvents([...DEFAULT_DIALOG_WEBHOOK_EVENTS]);
      setSelectedKeyId(null);
      setSecretCopied(false);
    }
    setConfigDialogOpen(open);
  };

  const getStatusBadge = (webhook: WebhookItem) => {
    if (!webhook.active) {
      return (
        <Badge variant="secondary" className="text-xs">
          Inactive
        </Badge>
      );
    }
    if (webhook.failCount >= 5) {
      return (
        <Badge variant="destructive" className="text-xs">
          Failing
        </Badge>
      );
    }
    return <Badge className="text-xs bg-green-100 text-green-800 hover:bg-green-100">Active</Badge>;
  };

  // Keys that don't yet have a webhook
  const keysWithoutWebhook = apiKeys.filter((k) => !webhookByKeyId.has(k.id));

  return (
    <Card className="mt-6">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <Webhook className="h-5 w-5" />
              Webhooks
            </CardTitle>
            <CardDescription>Receive notifications when analyses complete.</CardDescription>
          </div>

          {keysWithoutWebhook.length > 0 && (
            <Dialog open={configDialogOpen} onOpenChange={handleCloseConfigDialog}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Webhook
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-md">
                {createdSecret ? (
                  <>
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        <AlertTriangle className="h-5 w-5 text-amber-500" />
                        Copy Your Signing Secret
                      </DialogTitle>
                      <DialogDescription>
                        Use this secret to verify webhook signatures. It won't be shown again.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="relative">
                        <Input
                          readOnly
                          value={createdSecret}
                          className="pr-10 font-mono text-xs bg-slate-50"
                        />
                        <Button
                          size="icon"
                          variant="ghost"
                          className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
                          onClick={handleCopySecret}
                          aria-label={
                            secretCopied ? 'Webhook secret copied' : 'Copy webhook secret'
                          }
                          title="Copy webhook secret"
                        >
                          {secretCopied ? (
                            <Check className="h-4 w-4 text-green-500" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                      <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
                        <strong>Warning:</strong> This secret won't be shown again. Store it
                        securely to verify webhook signatures.
                      </div>
                    </div>
                    <DialogFooter>
                      <Button onClick={() => handleCloseConfigDialog(false)}>Done</Button>
                    </DialogFooter>
                  </>
                ) : (
                  <>
                    <DialogHeader>
                      <DialogTitle>Configure Webhook</DialogTitle>
                      <DialogDescription>
                        We'll POST a signed payload to your HTTPS endpoint for each event you tick.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div>
                        <Label>API Key</Label>
                        <select
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          value={selectedKeyId || ''}
                          onChange={(e) => setSelectedKeyId(e.target.value || null)}
                        >
                          <option value="">Select an API key...</option>
                          {keysWithoutWebhook.map((k) => (
                            <option key={k.id} value={k.id}>
                              {k.name} ({k.keyPrefix}...)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="webhook-url">Webhook URL</Label>
                        <Input
                          id="webhook-url"
                          placeholder="https://your-server.com/webhooks/genready"
                          value={webhookUrl}
                          onChange={(e) => setWebhookUrl(e.target.value)}
                          maxLength={2048}
                        />
                        <p className="text-xs text-slate-500 mt-1">Must be HTTPS</p>
                      </div>
                      <WebhookEventPicker
                        selected={webhookEvents}
                        onToggle={(id, next) =>
                          setWebhookEvents((prev) =>
                            next ? [...prev, id] : prev.filter((e) => e !== id),
                          )
                        }
                      />
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => handleCloseConfigDialog(false)}>
                        Cancel
                      </Button>
                      <Button
                        onClick={handleCreate}
                        disabled={
                          !selectedKeyId ||
                          !webhookUrl.trim() ||
                          webhookEvents.length === 0 ||
                          createMutation.isPending
                        }
                      >
                        {createMutation.isPending ? 'Creating...' : 'Create Webhook'}
                      </Button>
                    </DialogFooter>
                  </>
                )}
              </DialogContent>
            </Dialog>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {webhooks.length === 0 ? (
          <div className="text-center py-6 text-slate-500">
            <Webhook className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            <p className="text-sm">No webhooks configured yet.</p>
            <p className="text-xs mt-1">
              Add a webhook to receive notifications when API analyses complete.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {webhooks.map((webhook) => {
              const keyName = apiKeys.find((k) => k.id === webhook.apiKeyId)?.name || 'Unknown key';
              return (
                <div key={webhook.id} className="p-3 rounded-lg border bg-white">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{keyName}</span>
                      {getStatusBadge(webhook)}
                      {webhook.failCount > 0 && webhook.active && (
                        <span className="text-xs text-amber-600">
                          ({webhook.failCount} failures)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <Switch
                        checked={webhook.active}
                        aria-label={`Send webhooks for ${keyName}`}
                        onCheckedChange={(active) =>
                          toggleMutation.mutate({ id: webhook.id, active })
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => testMutation.mutate(webhook.id)}
                        disabled={testMutation.isPending}
                        title="Send test webhook"
                      >
                        <Send className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDeliveryLogId(deliveryLogId === webhook.id ? null : webhook.id)
                        }
                        title="View delivery log"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:text-red-700 hover:bg-red-50"
                            aria-label="Delete webhook"
                            title="Delete webhook"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete Webhook</AlertDialogTitle>
                            <AlertDialogDescription>
                              This will permanently delete the webhook for{' '}
                              <strong>{keyName}</strong>. You'll stop receiving notifications for
                              this API key.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-red-600 hover:bg-red-700"
                              onClick={() => deleteMutation.mutate(webhook.id)}
                            >
                              Delete
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 space-y-1">
                    <p className="font-mono truncate">{webhook.url}</p>
                    <div className="flex items-center gap-3">
                      <span>Secret: {webhook.secret}</span>
                      <span>Events: {webhook.events.join(', ')}</span>
                      {webhook.lastDeliveryAt && (
                        <span>
                          Last delivery: {new Date(webhook.lastDeliveryAt).toLocaleString()}
                          {webhook.lastDeliveryStatus && <> ({webhook.lastDeliveryStatus})</>}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Delivery log */}
                  {deliveryLogId === webhook.id && deliveriesData && (
                    <div className="mt-3 border-t pt-3">
                      <p className="text-xs font-medium text-slate-700 mb-2">Recent Deliveries</p>
                      {deliveriesData.deliveries.length === 0 ? (
                        <p className="text-xs text-slate-400">No deliveries yet</p>
                      ) : (
                        <div className="space-y-1">
                          {deliveriesData.deliveries.map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center gap-2 text-xs py-1 border-b last:border-0"
                            >
                              {d.statusCode && d.statusCode >= 200 && d.statusCode < 300 ? (
                                <CheckCircle2 className="h-3 w-3 text-green-500 flex-shrink-0" />
                              ) : (
                                <XCircle className="h-3 w-3 text-red-500 flex-shrink-0" />
                              )}
                              <span className="text-slate-600">{d.event}</span>
                              <span className="text-slate-400">{d.statusCode || 'ERR'}</span>
                              {d.durationMs && (
                                <span className="text-slate-400">{d.durationMs}ms</span>
                              )}
                              <span className="text-slate-400 ml-auto">
                                {new Date(d.deliveredAt).toLocaleString()}
                              </span>
                              {d.attempt > 1 && (
                                <Badge variant="secondary" className="text-[10px] py-0">
                                  retry #{d.attempt}
                                </Badge>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function KeyRow({
  apiKey,
  siteHostname,
  onRevoke,
  onRotate,
  isRotating,
}: {
  apiKey: ApiKeyItem;
  /** Hostname of the site a one-site key is limited to. */
  siteHostname?: string;
  onRevoke: (id: string) => void;
  onRotate: (id: string) => void;
  isRotating: boolean;
}) {
  const isRevoked = !!apiKey.revokedAt;
  const isExpiring = apiKey.expiresAt && !isRevoked && new Date(apiKey.expiresAt) > new Date();

  return (
    <div
      className={`flex items-center justify-between p-3 rounded-lg border ${
        isRevoked ? 'bg-slate-50' : isExpiring ? 'bg-amber-50 border-amber-200' : 'bg-white'
      }`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="font-medium text-sm text-slate-900">{apiKey.name}</span>
          {isRevoked ? (
            <Badge variant="destructive" className="text-xs">
              Revoked
            </Badge>
          ) : isExpiring ? (
            <Badge className="text-xs bg-amber-100 text-amber-800 hover:bg-amber-100">
              Expiring
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-xs">
              Active
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
          <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-slate-700">
            {apiKey.keyPrefix}••••••••
          </code>
          <span className="flex items-center gap-1">
            <Clock className="h-3 w-3" />
            Created {new Date(apiKey.createdAt).toLocaleDateString()}
          </span>
          {apiKey.domainId && (
            <span className="font-medium text-slate-700">Only {siteHostname ?? 'one site'}</span>
          )}
          {apiKey.lastUsedAt && (
            <span>Last used {new Date(apiKey.lastUsedAt).toLocaleDateString()}</span>
          )}
          {isExpiring && apiKey.expiresAt && (
            <span className="text-amber-700 font-medium">
              Expires {new Date(apiKey.expiresAt).toLocaleString()}
            </span>
          )}
        </div>
        <ApiKeyScopeList scopes={apiKey.scopes ?? []} />
      </div>

      {!isRevoked && (
        <div className="flex items-center gap-1">
          {!isExpiring && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  title="Rotate key"
                  aria-label={`Rotate ${apiKey.name}`}
                  disabled={isRotating}
                >
                  <RefreshCw className={`h-4 w-4 ${isRotating ? 'animate-spin' : ''}`} />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Rotate API Key</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will create a new key with the same permissions. The old key{' '}
                    <strong>{apiKey.name}</strong> will remain active for 24 hours, then
                    automatically stop working.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => onRotate(apiKey.id)}>
                    Rotate Key
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="text-red-600 hover:text-red-700 hover:bg-red-50"
                aria-label={`Revoke ${apiKey.name}`}
                title="Revoke key"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Revoke API Key</AlertDialogTitle>
                <AlertDialogDescription>
                  Are you sure you want to revoke <strong>{apiKey.name}</strong>? Any applications
                  using this key will immediately lose access. This action cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-red-600 hover:bg-red-700"
                  onClick={() => onRevoke(apiKey.id)}
                >
                  Revoke Key
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    </div>
  );
}

/** Pure SVG bar chart for daily usage */
function UsageChart({
  days,
}: {
  days: Array<{ date: string; apiCalls: number; reports: number }>;
}) {
  const maxValue = Math.max(1, ...days.map((d) => Math.max(d.apiCalls, d.reports)));
  const chartHeight = 120;
  const barWidth = Math.max(8, Math.min(24, Math.floor(600 / days.length) - 4));

  return (
    <div className="overflow-x-auto">
      <svg
        width={Math.max(300, days.length * (barWidth + 4) + 40)}
        height={chartHeight + 40}
        className="text-slate-400"
      >
        {/* Y-axis gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = chartHeight - frac * chartHeight + 10;
          return (
            <g key={frac}>
              <line x1={30} y1={y} x2="100%" y2={y} stroke="currentColor" strokeOpacity={0.15} />
              <text x={26} y={y + 3} textAnchor="end" fontSize={9} fill="currentColor">
                {Math.round(maxValue * frac)}
              </text>
            </g>
          );
        })}

        {/* Bars */}
        {days.map((day, i) => {
          const x = 34 + i * (barWidth + 4);
          const apiH = (day.apiCalls / maxValue) * chartHeight;
          const repH = (day.reports / maxValue) * chartHeight;
          const dayNum = new Date(day.date + 'T00:00:00Z').getUTCDate();

          return (
            <g key={day.date}>
              {/* API calls bar */}
              <rect
                x={x}
                y={chartHeight - apiH + 10}
                width={barWidth / 2 - 1}
                height={apiH}
                rx={2}
                className="fill-blue-400"
              >
                <title>
                  {day.date}: {day.apiCalls} API calls
                </title>
              </rect>
              {/* Reports bar */}
              <rect
                x={x + barWidth / 2}
                y={chartHeight - repH + 10}
                width={barWidth / 2 - 1}
                height={repH}
                rx={2}
                className="fill-emerald-400"
              >
                <title>
                  {day.date}: {day.reports} reports
                </title>
              </rect>
              {/* Day label */}
              {(days.length <= 15 || i % 2 === 0) && (
                <text
                  x={x + barWidth / 2}
                  y={chartHeight + 24}
                  textAnchor="middle"
                  fontSize={9}
                  fill="currentColor"
                >
                  {dayNum}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="flex items-center gap-4 text-xs text-slate-500 mt-1">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-blue-400" /> API Calls
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" /> Reports
        </span>
      </div>
    </div>
  );
}
