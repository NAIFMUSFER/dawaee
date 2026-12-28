import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
const { createHarness } = createRequire(import.meta.url)('./profile-screen-harness.cjs');
const screens: any[] = [];
afterEach(() => { for (const h of screens.splice(0)) h.unmount(); });
const email = 'test@example.test';
const session = { userId:'synthetic-account', accessToken:'synthetic', refreshToken:'test' };
function open(path: string, mocks: Record<string, unknown> = {}, platform = 'android') {
  const h = createHarness(resolve('apps/mobile',path), resolve('apps/mobile/src/hooks/useRequestScope.ts'), {isSelf:true}, {
    'react-native': { Platform: {OS:platform}, Keyboard: { dismiss() {} }, View:'View', Pressable:'Pressable', Switch:'Switch' },
    '@/api/auth-connection': { waitForAuthServer: async () => undefined },
    '@/security/phone-proof': {phoneVerificationSupported:true},
    '@/storage/pending-invite': {landingAfterAuth: async () => '/caregiver/accept'},
    ...mocks,
  });
  screens.push(h);
  h.app.signInWithTokens = vi.fn(async () => { h.app.signedIn=true; h.render(); });
  h.field = (label:string) => h.find('Field',(p:any)=>p.label===label);
  h.press = async (label:string) => {
    const button=h.find('Button',(p:any)=>p.label===label);
    expect(button.disabled).toBeFalsy();
    button.onPress(); await h.flush();
  };
  return h;
}
describe('Android registration without SMS', () => {
  it('proves the mailbox and returns to the invitation without collecting a number', async () => {
    const saveRegistrationPhone=vi.fn();
    const h=open('app/(auth)/sign-up.tsx',{'@/storage/registration-phone':{saveRegistrationPhone}});
    expect(h.field('invite.phone')).toBeNull();
    h.field('auth.displayName').onChangeText('Visitor');
    h.field('emailAccount.email').onChangeText(email);
    h.field('auth.password').onChangeText('synthetic-password');
    await h.flush(); await h.press('auth.sendEmailCode');
    expect(h.requests[0].payload).toEqual({email,locale:'en'});
    h.requests[0].resolve({challenge:'synthetic', retryAfterSeconds:60}); await h.flush();
    h.field('auth.emailCode').onChangeText('١٢٣٤٥٦'); await h.flush();
    await h.press('auth.completeInApp');
    expect(h.requests[1].payload.code).toBe('123456');
    expect(h.requests[1].payload).not.toHaveProperty('phone');
    h.requests[1].resolve(session); await h.flush();
    expect(h.app.signInWithTokens).toHaveBeenCalled();
    expect(saveRegistrationPhone).not.toHaveBeenCalled();
    expect(h.find('PhoneVerification')).toBeNull();
    expect(h.routes).toEqual(['/caregiver/accept']);
  });
  it('does not resume an old registration SMS after a password login',async()=>{
    const readRegistrationPhone=vi.fn(async()=>({email,phone:'+966500000001'}));
    const clearRegistrationPhone=vi.fn(async()=>undefined);
    const h=open('app/(auth)/sign-in.tsx',{'@/storage/registration-phone':{readRegistrationPhone,clearRegistrationPhone}});
    h.field('auth.identifier').onChangeText(email);h.field('auth.password').onChangeText('synthetic-password');
    await h.flush();await h.press('auth.signIn');
    h.requests[0].resolve(session);await h.flush();
    expect(readRegistrationPhone).not.toHaveBeenCalled();
    expect(clearRegistrationPhone).toHaveBeenCalledWith(email);
    expect(h.routes).toEqual(['/caregiver/accept']);
  });
  it.each(['android','ios'])('routes new Google users correctly on %s',async platform=>{
    const h=open('src/components/GoogleAuthButton.tsx',{
      __props:{},__exportName:'GoogleAuthButton','./ui':{Button:'Button',Banner:'Banner'},
      '@/security/google-sign-in':{googleSignInConfigured:true,googleSignIn:async()=>'synthetic-google'},
    },platform);
    h.requests[0].resolve({available:true});await h.flush();
    await h.press('auth.continueGoogle');
    expect(h.requests[1].route).toBe('/v1/auth/google');
    h.requests[1].resolve({...session,isNewUser:true});await h.flush();
    expect(h.app.signInWithTokens).toHaveBeenCalled();
    expect(h.routes).toEqual([platform==='android'?'/caregiver/accept':'/settings/phone-verification?source=google']);
  });
  it('keeps the iOS phone field',()=>{
    expect(open('app/(auth)/sign-up.tsx',{},'ios').field('invite.phone')).toBeTruthy();
  });
  it('creates a QR for a verified email without an SMS recipient',async()=>{
    const h=open('app/caregiver/invite.tsx',{'expo-sms':{},'expo-clipboard':{},'@/components/QrCode':{QrCode:'QrCode'}});
    h.field('invite.name').onChangeText('Family');
    h.field('invite.recipient').onChangeText(email.toUpperCase());
    await h.flush();await h.press('invite.send');
    expect(h.requests[0].payload).toMatchObject({invitedEmail:email,channel:'link'});
    expect(h.requests[0].payload).not.toHaveProperty('invitedPhone');
    const invitationLink='https://example.test/invite#/invite/synthetic';
    h.requests[0].resolve({invitationLink,relationshipId:'r'});await h.flush();
    expect(h.find('QrCode').value).toBe(invitationLink);
    expect(h.find('Button',(p:any)=>p.label==='invite.sendSms')).toBeNull();
  });
});
