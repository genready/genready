// Setup script to generate the new DATABASE_URL with app_user role
import { parse } from 'url';

// Parse the existing DATABASE_URL
const existingUrl = process.env.DATABASE_URL;

if (!existingUrl) {
  console.error('❌ DATABASE_URL environment variable is not set');
  process.exit(1);
}

try {
  // Parse the existing URL
  const url = new URL(existingUrl);
  
  // Replace the username and password
  url.username = 'app_user';
  url.password = 'ChangeThisSecurePassword123!@#';  // This should be changed to a secure password
  
  console.log('🔐 New Database Connection Configuration');
  console.log('=========================================\n');
  
  console.log('📝 Add this to your environment variables (.env file):');
  console.log('------------------------------------------------------');
  console.log(`DATABASE_URL=${url.toString()}\n`);
  
  console.log('⚠️  IMPORTANT STEPS:');
  console.log('1. Change the password in the database first:');
  console.log(`   ALTER ROLE app_user WITH PASSWORD 'your_secure_password_here';`);
  console.log('2. Update the DATABASE_URL with the new password');
  console.log('3. Restart your application to use the new connection\n');
  
  console.log('✅ Benefits of using app_user role:');
  console.log('- Row Level Security (RLS) policies will be enforced');
  console.log('- Users can only access their own data');
  console.log('- Admins can still see all data (per RLS policies)');
  console.log('- No BYPASSRLS privilege means better security\n');
  
  console.log('🔍 Current role comparison:');
  console.log('- neondb_owner: Has BYPASSRLS (bypasses all security)');
  console.log('- app_user: No BYPASSRLS (respects RLS policies)');
  
} catch (error) {
  console.error('❌ Error parsing DATABASE_URL:', error);
  process.exit(1);
}