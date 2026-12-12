import { describe, expect, it } from 'vitest';
import { pageName } from './Team';

describe('the activity log shows page names, not addresses', () => {
  it('drops codes added by Facebook / Messenger, keeps the tab', () => {
    expect(pageName('/?k3Mzc4OAABH2UTWH8MqjQ5Y43lMKhZNNFaxKgMkZ7BlgB1zkZZAUIOuy3Xa-fisNFxK8oO_aem_4Gn_jBteNP_H')).toBe('اليوم');
    expect(pageName('/settings?tab=users')).toBe('الإعدادات › المستخدمين');
    expect(pageName('/insights?tab=market&p=30')).toBe('التحليلات › أمازون ونون');
    expect(pageName('/files')).toBe('الملفات');
    expect(pageName('/something-new')).toBe('/something-new');
  });
});
