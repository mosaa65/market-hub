SELECT email, phone, right(id::text,8) FROM auth.users LIMIT 10;
