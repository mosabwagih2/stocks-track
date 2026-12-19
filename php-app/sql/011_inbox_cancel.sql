-- The inbox takes cancel requests too: a message in the Operation group that asks to cancel an order («gc8988 الغاء بعد
-- اذنك»). One item per order code (`ref`); its photo (the crossed-out waybill, when one was sent with it) is the file, so an
-- item may have none. Nothing is cancelled here: the app opens its usual «إلغاء أوردر» screen for a person to confirm.
ALTER TABLE inbox MODIFY file_id BIGINT UNSIGNED NULL;
ALTER TABLE inbox ADD COLUMN ref VARCHAR(20) NOT NULL DEFAULT '' AFTER caption;
