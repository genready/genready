import { useRef, useState, useEffect } from 'react';
import { Link } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
import { hasFeature } from '@shared/plans';
import { useBrandNameSave, useBrandLogoUpload, useBrandLogoRemove } from '@/hooks/use-branding';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Loader2, ImagePlus, Trash2, Lock } from 'lucide-react';

export default function ProfileBranding() {
  const { user } = useAuth();
  const entitled = user?.role === 'admin' || hasFeature(user?.plan ?? null, 'report.whiteLabel');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveName = useBrandNameSave();
  const uploadLogo = useBrandLogoUpload();
  const removeLogo = useBrandLogoRemove();

  const [brandName, setBrandName] = useState(user?.brandName ?? '');

  // Keep the field in sync when the user record refreshes (e.g. after save).
  useEffect(() => {
    setBrandName(user?.brandName ?? '');
  }, [user?.brandName]);

  if (!entitled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>White-label Branding</CardTitle>
          <CardDescription>Put your own brand on exported PDF reports</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-center text-center py-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
              <Lock className="h-5 w-5 text-slate-500" />
            </div>
            <p className="font-semibold text-slate-900">Available on the Agency plan</p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              Replace GenReady branding with your own company name and logo on every PDF report you
              hand to clients.
            </p>
            <Button asChild className="mt-4">
              <Link href="/pricing" data-testid="button-branding-upgrade">
                Upgrade to Agency
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const logoUrl = user?.brandLogo || null;
  const nameChanged = (user?.brandName ?? '') !== brandName;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadLogo.mutate(file);
    // Allow re-selecting the same file after a remove.
    e.target.value = '';
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>White-label Branding</CardTitle>
        <CardDescription>
          Your company name and logo appear on exported PDF reports instead of GenReady.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Brand name */}
        <div className="space-y-2">
          <Label htmlFor="brand-name" className="text-slate-600">
            Company / brand name
          </Label>
          <div className="flex gap-2">
            <Input
              id="brand-name"
              value={brandName}
              maxLength={120}
              placeholder={user?.name || 'Your company'}
              onChange={(e) => setBrandName(e.target.value)}
              data-testid="input-brand-name"
            />
            <Button
              onClick={() => saveName.mutate(brandName.trim())}
              disabled={!nameChanged || saveName.isPending}
              data-testid="button-save-brand-name"
            >
              {saveName.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
            </Button>
          </div>
          <p className="text-xs text-slate-400">
            Leave blank to use your account name ({user?.name}).
          </p>
        </div>

        <Separator />

        {/* Brand logo */}
        <div className="space-y-3">
          <Label className="text-slate-600">Logo</Label>
          <div className="flex items-center gap-5">
            <div className="flex h-24 w-40 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 overflow-hidden">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Brand logo"
                  className="max-h-full max-w-full object-contain"
                  data-testid="img-brand-logo"
                />
              ) : (
                <span className="text-xs text-slate-400">No logo</span>
              )}
            </div>
            <div className="space-y-2">
              <Button
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadLogo.isPending}
                data-testid="button-upload-logo"
              >
                {uploadLogo.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="mr-2 h-4 w-4" />
                )}
                {logoUrl ? 'Replace logo' : 'Upload logo'}
              </Button>
              {logoUrl && (
                <Button
                  variant="ghost"
                  className="text-slate-500 hover:text-red-600"
                  onClick={() => removeLogo.mutate()}
                  disabled={removeLogo.isPending}
                  data-testid="button-remove-logo"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove
                </Button>
              )}
              <p className="text-xs text-slate-400">PNG, JPG or SVG. Max 2MB.</p>
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/svg+xml,image/webp"
            onChange={handleFileChange}
            className="hidden"
            data-testid="input-logo-file"
          />
        </div>
      </CardContent>
    </Card>
  );
}
