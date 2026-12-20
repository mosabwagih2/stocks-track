<?php
declare(strict_types=1);

namespace Femini\Auth;

/** The permission vocabulary. Mirrors PERMS / ROLE_DEFAULT / DOC_PERM in the browser app. */
final class Permissions
{
    /** key => Arabic label */
    public const ALL = [
        'money' => 'يشوف الفلوس والتكلفة',
        'scan' => 'شحن بالإسكان',
        'returns' => 'فرز المرتجع وإرساله',
        'receive' => 'استلام توريدات المصنع',
        'internal' => 'هالك / غسيل / مفقود',
        'ship' => 'توريد للمحل',
        'count' => 'الجرد',
        'swap' => 'تبديل مقاس',
        'negdetail' => 'يشوف تفاصيل «الرصيد لا يسمح»',
        'pickup' => 'رفع بيك أب',
        'cancel' => 'إلغاء أوردر',
        'catalog' => 'تعديل الأصناف والموديلات',
        'supplies' => 'المستلزمات',
        'close' => 'قفل اليوم وفتحه',
        'settings' => 'الإعدادات',
        'users' => 'المستخدمين والصلاحيات',
        'tickets' => 'متابعة كل تذاكر الأوردرات',
        'team' => 'الحضور وسجل النشاط',
        'mfg' => 'أوردرات التصنيع (المصنع)',
        'retok' => 'موافقة المرتجعات',
        'fdsend' => 'إرسال توريدات المصنع',
        // the factory (المصنع / MRP): its pages and data; in no default role, so only the admin has it until given
        'mrp' => 'صفحة التصنيع',
    ];

    /** Document / move type => permission needed to post it. */
    public const DOC = [
        'SCN' => 'scan', 'RTN' => 'returns', 'RCV' => 'receive', 'FRC' => 'internal',
        'FSD' => 'internal', 'CLN' => 'internal', 'LOS' => 'internal', 'SHP' => 'ship', 'SRT' => 'ship',
        'CNT' => 'count', 'CXL' => 'cancel', 'SWP' => 'swap',
        'HLD' => 'internal', 'MOV' => 'internal',
        'MKS' => 'scan', 'MKR' => 'returns',
    ];

    public const DEFAULT_ROLES = [
        // the owner: everything, and alone sees collections, the day close and the settlement sheets
        'admin' => ['name' => 'أدمن', 'perms' => ['*']],
        // runs everything, money included, but collections and the day close (the admin's alone, whatever the permissions)
        'manager' => ['name' => 'مدير', 'perms' => ['money', 'scan', 'returns', 'receive', 'internal', 'ship', 'count', 'swap', 'negdetail', 'pickup', 'cancel', 'catalog', 'supplies', 'close', 'settings', 'users', 'tickets', 'team', 'mfg', 'retok', 'fdsend']],
        'sup'   => ['name' => 'مشرف مخزن', 'perms' => ['scan', 'returns', 'receive', 'internal', 'ship', 'count', 'swap', 'pickup', 'cancel', 'catalog', 'supplies', 'close']],
        'pack'  => ['name' => 'موظف شحن', 'perms' => ['scan', 'returns', 'swap']],
        'view'  => ['name' => 'مراجعة (قراءة فقط)', 'perms' => ['money']],
        // the factory: sees the production orders, marks them started / closed and writes notes; nothing else
        'factory' => ['name' => 'المصنع', 'perms' => ['mfg', 'fdsend']],
    ];

    public static function can(array $user, string $perm): bool
    {
        $perms = $user['perms'] ?? [];
        // a stocktake can always fix sizes too: «count» includes the size swap (mirrored in fake-server.ts and access.ts)
        if ($perm === 'swap' && in_array('count', $perms, true)) {
            return true;
        }
        return in_array('*', $perms, true) || in_array($perm, $perms, true);
    }

    public static function canAny(array $user, array $perms): bool
    {
        foreach ($perms as $p) {
            if (self::can($user, $p)) {
                return true;
            }
        }
        return false;
    }

    /** True for anyone who may change something at all ("view" users hold only the read-only "money" permission). */
    public static function canWrite(array $user): bool
    {
        foreach ($user['perms'] ?? [] as $p) {
            if ($p === '*' || ($p !== 'money' && isset(self::ALL[$p]))) {
                return true;
            }
        }
        return false;
    }

    /**
     * What a role may do, as shown to $viewer: «mrp» (صفحة التصنيع) is shown to the admin alone, so whoever manages users
     * never learns the factory exists, even when a role holds it.
     */
    public static function shownTo(array $viewer, array $perms): array
    {
        return self::isAdmin($viewer) ? $perms : array_values(array_filter($perms, static fn($p) => $p !== 'mrp'));
    }

    public static function isAdmin(array $user): bool
    {
        return in_array('*', $user['perms'] ?? [], true);
    }

    /** The admin, or a manager (role «مدير»): the warehouse's management actions (opening balance, reversing a document). */
    public static function isManager(array $user): bool
    {
        return self::isAdmin($user) || ($user['role'] ?? '') === 'manager';
    }
}
