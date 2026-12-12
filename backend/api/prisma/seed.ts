/* eslint-disable @typescript-eslint/no-require-imports */
import {
  PrismaClient,
  Role,
  Gender,
  AppointmentStatus,
  LabOrderStatus,
  LabPriority,
  PrescriptionStatus,
  InvoiceStatus,
  PaymentMethod,
  BedStatus,
} from '@prisma/client';

const prisma = new PrismaClient();

const DEV_PASSWORD = process.env.SEED_PASSWORD ?? 'DemoPass#12345';
const HOSPITAL_CODE = 'DEMO-001';

// Uses whichever hashing lib the project already has installed.
function loadHasher(): (pw: string) => Promise<string> {
  for (const name of ['bcrypt', 'bcryptjs']) {
    try {
      const mod = require(name);
      const lib = mod.default ?? mod;
      return (pw: string) => lib.hash(pw, 10);
    } catch {
      // try next
    }
  }
  throw new Error(
    'Neither bcrypt nor bcryptjs is installed. Check which hashing library src/auth/auth.service.ts uses and edit loadHasher().',
  );
}

const daysFromNow = (d: number, hour = 10) => {
  const t = new Date();
  t.setDate(t.getDate() + d);
  t.setHours(hour, 0, 0, 0);
  return t;
};

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed in production.');
  }
  const hash = loadHasher();
  const passwordHash = await hash(DEV_PASSWORD);

  // ---- Organization + hospital -------------------------------------------
  const org =
    (await prisma.organization.findFirst({ where: { name: 'Demo Health Group' } })) ??
    (await prisma.organization.create({ data: { name: 'Demo Health Group' } }));

  const hospital = await prisma.hospital.upsert({
    where: { code: HOSPITAL_CODE },
    update: {},
    create: {
      organizationId: org.id,
      name: 'Demo General Hospital',
      code: HOSPITAL_CODE,
      address: '12 Synthetic Road, Karachi',
      phone: '+92-21-0000000',
      email: 'info@demo-hospital.test',
    },
  });
  const hospitalId = hospital.id;

  // ---- Departments -------------------------------------------------------
  const deptNames = ['General Medicine', 'Cardiology', 'Pediatrics', 'Laboratory', 'Pharmacy'];
  const dept: Record<string, string> = {};
  for (const name of deptNames) {
    const d = await prisma.department.upsert({
      where: { hospitalId_name: { hospitalId, name } },
      update: {},
      create: { hospitalId, name },
    });
    dept[name] = d.id;
  }

  // ---- Users (one per role, two doctors) ---------------------------------
  const userDefs: {
    key: string;
    email: string;
    firstName: string;
    lastName: string;
    role: Role;
    department?: string;
  }[] = [
    { key: 'admin', email: 'admin@demo-hospital.test', firstName: 'Ayesha', lastName: 'Khan', role: Role.HOSPITAL_ADMIN },
    { key: 'doc1', email: 'dr.malik@demo-hospital.test', firstName: 'Imran', lastName: 'Malik', role: Role.DOCTOR, department: 'General Medicine' },
    { key: 'doc2', email: 'dr.siddiqui@demo-hospital.test', firstName: 'Sana', lastName: 'Siddiqui', role: Role.DOCTOR, department: 'Cardiology' },
    { key: 'nurse', email: 'nurse@demo-hospital.test', firstName: 'Nida', lastName: 'Raza', role: Role.NURSE, department: 'General Medicine' },
    { key: 'lab', email: 'lab@demo-hospital.test', firstName: 'Bilal', lastName: 'Ahmed', role: Role.LAB_TECH, department: 'Laboratory' },
    { key: 'pharmacist', email: 'pharmacy@demo-hospital.test', firstName: 'Hira', lastName: 'Javed', role: Role.PHARMACIST, department: 'Pharmacy' },
    { key: 'reception', email: 'reception@demo-hospital.test', firstName: 'Omar', lastName: 'Farooq', role: Role.RECEPTIONIST },
  ];

  const users: Record<string, string> = {};
  for (const u of userDefs) {
    const row = await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: {
        hospitalId,
        departmentId: u.department ? dept[u.department] : null,
        email: u.email,
        passwordHash,
        firstName: u.firstName,
        lastName: u.lastName,
        role: u.role,
      },
    });
    users[u.key] = row.id;
  }

  await prisma.doctorProfile.upsert({
    where: { userId: users.doc1 },
    update: {},
    create: { hospitalId, userId: users.doc1, specialization: 'Internal Medicine', licenseNumber: 'PMC-DEMO-1001' },
  });
  await prisma.doctorProfile.upsert({
    where: { userId: users.doc2 },
    update: {},
    create: { hospitalId, userId: users.doc2, specialization: 'Cardiology', licenseNumber: 'PMC-DEMO-1002' },
  });

  // ---- Transactional data: only on a fresh hospital ----------------------
  const existingPatients = await prisma.patient.count({ where: { hospitalId } });
  if (existingPatients > 0) {
    console.log('Demo hospital already has patients, skipping sample clinical data.');
    printSummary();
    return;
  }

  // Patients (all synthetic)
  const patientDefs: [string, string, string, Gender][] = [
    ['Ali', 'Hassan', '1985-03-12', Gender.MALE],
    ['Fatima', 'Noor', '1992-07-25', Gender.FEMALE],
    ['Usman', 'Sheikh', '1978-11-02', Gender.MALE],
    ['Zainab', 'Ali', '2015-05-18', Gender.FEMALE],
    ['Hamza', 'Qureshi', '1969-01-30', Gender.MALE],
    ['Maryam', 'Iqbal', '1990-09-09', Gender.FEMALE],
    ['Danish', 'Butt', '2001-12-14', Gender.MALE],
    ['Sara', 'Mirza', '1983-04-21', Gender.FEMALE],
    ['Kamran', 'Yousuf', '1957-08-08', Gender.MALE],
    ['Laiba', 'Shah', '2010-02-27', Gender.FEMALE],
    ['Tariq', 'Mehmood', '1975-06-16', Gender.MALE],
    ['Rabia', 'Anwar', '1996-10-05', Gender.FEMALE],
  ];
  const patients: string[] = [];
  for (let i = 0; i < patientDefs.length; i++) {
    const [firstName, lastName, dob, gender] = patientDefs[i];
    const p = await prisma.patient.create({
      data: {
        hospitalId,
        mrn: `MRN-${String(i + 1).padStart(4, '0')}`,
        firstName,
        lastName,
        dateOfBirth: new Date(dob),
        gender,
        phone: `+92-300-000${String(1000 + i)}`,
        address: 'Synthetic address, Karachi',
        medicalRecord: {
          create: {
            hospitalId,
            bloodGroup: ['A+', 'B+', 'O+', 'AB+'][i % 4],
            allergies: i % 5 === 0 ? 'Penicillin' : null,
            chronicConditions: i % 4 === 0 ? 'Hypertension' : null,
            updatedById: users.admin,
          },
        },
      },
    });
    patients.push(p.id);
  }

  // Appointments: past (completed), today and upcoming (scheduled), a few others
  const apptPlan: [number, number, number, AppointmentStatus, string][] = [
    // [patientIdx, dayOffset, hour, status, reason]
    [0, -7, 9, AppointmentStatus.COMPLETED, 'Fever and cough'],
    [1, -6, 11, AppointmentStatus.COMPLETED, 'Routine checkup'],
    [4, -5, 10, AppointmentStatus.COMPLETED, 'Chest pain follow-up'],
    [2, -3, 14, AppointmentStatus.NO_SHOW, 'Back pain'],
    [5, -2, 15, AppointmentStatus.CANCELLED, 'Headache'],
    [3, 0, 9, AppointmentStatus.SCHEDULED, 'Child vaccination'],
    [6, 0, 11, AppointmentStatus.SCHEDULED, 'Skin rash'],
    [7, 1, 10, AppointmentStatus.SCHEDULED, 'Diabetes review'],
    [8, 1, 12, AppointmentStatus.SCHEDULED, 'Blood pressure check'],
    [9, 2, 9, AppointmentStatus.SCHEDULED, 'Cough and cold'],
    [10, 3, 16, AppointmentStatus.SCHEDULED, 'Knee pain'],
    [11, 4, 10, AppointmentStatus.SCHEDULED, 'Prenatal checkup'],
  ];
  const appointmentIds: string[] = [];
  for (let i = 0; i < apptPlan.length; i++) {
    const [pi, day, hour, status, reason] = apptPlan[i];
    const startsAt = daysFromNow(day, hour);
    const endsAt = new Date(startsAt.getTime() + 30 * 60 * 1000);
    const a = await prisma.appointment.create({
      data: {
        hospitalId,
        patientId: patients[pi],
        doctorId: i % 2 === 0 ? users.doc1 : users.doc2,
        startsAt,
        endsAt,
        reason,
        status,
      },
    });
    appointmentIds.push(a.id);
  }

  // Consultations for the completed appointments
  const consults: [number, number, string, string][] = [
    [0, 0, 'Fever and cough for 3 days', 'Viral upper respiratory infection'],
    [1, 1, 'Routine checkup', 'No abnormality detected'],
    [4, 2, 'Chest pain on exertion', 'Stable angina, further tests ordered'],
  ];
  for (const [pi, ai, complaint, diagnosis] of consults) {
    await prisma.consultation.create({
      data: {
        hospitalId,
        patientId: patients[pi],
        doctorId: ai === 2 ? users.doc2 : ai % 2 === 0 ? users.doc1 : users.doc2,
        appointmentId: appointmentIds[ai],
        complaint,
        diagnosis,
        notes: 'Synthetic consultation note.',
      },
    });
  }

  // Lab orders in different states
  await prisma.labOrder.create({
    data: { hospitalId, patientId: patients[4], orderedById: users.doc2, testName: 'ECG', priority: LabPriority.URGENT, status: LabOrderStatus.ORDERED },
  });
  await prisma.labOrder.create({
    data: { hospitalId, patientId: patients[4], orderedById: users.doc2, testName: 'Lipid Profile', status: LabOrderStatus.IN_PROGRESS },
  });
  await prisma.labOrder.create({
    data: { hospitalId, patientId: patients[0], orderedById: users.doc1, testName: 'Complete Blood Count', status: LabOrderStatus.ORDERED },
  });
  await prisma.labOrder.create({
    data: {
      hospitalId,
      patientId: patients[1],
      orderedById: users.doc1,
      testName: 'Fasting Blood Sugar',
      status: LabOrderStatus.COMPLETED,
      result: '92 mg/dL (normal)',
      resultById: users.lab,
      resultAt: daysFromNow(-5, 13),
      releasedAt: daysFromNow(-5, 14),
      releasedById: users.lab,
    },
  });
  await prisma.labOrder.create({
    data: { hospitalId, patientId: patients[2], orderedById: users.doc1, testName: 'X-Ray Lumbar Spine', status: LabOrderStatus.CANCELLED },
  });

  // Medicines + opening stock (two below reorder level to show alerts)
  const meds: [string, string, number, number][] = [
    ['Paracetamol 500mg', 'tablet', 400, 100],
    ['Amoxicillin 500mg', 'capsule', 150, 50],
    ['Metformin 500mg', 'tablet', 25, 60],
    ['Amlodipine 5mg', 'tablet', 8, 40],
    ['Omeprazole 20mg', 'capsule', 200, 50],
    ['ORS Sachet', 'sachet', 300, 80],
  ];
  for (const [name, unit, quantity, reorderAt] of meds) {
    await prisma.medicine.create({
      data: {
        hospitalId,
        name,
        unit,
        quantity,
        reorderAt,
        movements: {
          create: { hospitalId, userId: users.pharmacist, type: 'RECEIVE', change: quantity, reason: 'Opening stock (seed)' },
        },
      },
    });
  }

  // Prescriptions
  await prisma.prescription.create({
    data: {
      hospitalId,
      patientId: patients[0],
      prescriberId: users.doc1,
      status: PrescriptionStatus.PENDING,
      notes: 'Take after meals',
      items: {
        create: [
          { medicine: 'Paracetamol 500mg', dose: '500mg', frequency: 'Three times daily', durationDays: 5, quantity: 15 },
          { medicine: 'Omeprazole 20mg', dose: '20mg', frequency: 'Once daily', durationDays: 5, quantity: 5 },
        ],
      },
    },
  });
  await prisma.prescription.create({
    data: {
      hospitalId,
      patientId: patients[4],
      prescriberId: users.doc2,
      status: PrescriptionStatus.DISPENSED,
      dispensedById: users.pharmacist,
      dispensedAt: daysFromNow(-5, 15),
      items: { create: [{ medicine: 'Amlodipine 5mg', dose: '5mg', frequency: 'Once daily', durationDays: 30, quantity: 30 }] },
    },
  });

  // Ward, beds and one admission
  const ward = await prisma.ward.create({ data: { hospitalId, name: 'General Ward', description: 'Male and female general beds' } });
  const bedIds: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const bed = await prisma.bed.create({
      data: { hospitalId, wardId: ward.id, label: `G-${String(i).padStart(2, '0')}`, status: i === 6 ? BedStatus.MAINTENANCE : BedStatus.AVAILABLE },
    });
    bedIds.push(bed.id);
  }
  await prisma.admission.create({
    data: { hospitalId, patientId: patients[8], bedId: bedIds[0], admittedById: users.doc1, admittedAt: daysFromNow(-1, 8), notes: 'Observation for blood pressure' },
  });
  await prisma.bed.update({ where: { id: bedIds[0] }, data: { status: BedStatus.OCCUPIED } });

  // Vitals recorded by the nurse
  await prisma.careRecord.create({
    data: { hospitalId, patientId: patients[8], recordedById: users.nurse, systolic: 150, diastolic: 95, pulse: 82, temperatureC: 36.8, oxygenSat: 97, note: 'On admission' },
  });
  await prisma.careRecord.create({
    data: { hospitalId, patientId: patients[8], recordedById: users.nurse, systolic: 138, diastolic: 88, pulse: 78, temperatureC: 36.7, oxygenSat: 98, note: 'Morning round' },
  });

  // Billing: one paid, one pending (amounts are whole currency units)
  const paid = await prisma.invoice.create({
    data: {
      hospitalId,
      patientId: patients[1],
      number: 'INV-0001',
      status: InvoiceStatus.PAID,
      total: 2500,
      paidAmount: 2500,
      createdById: users.reception,
      items: { create: [{ description: 'Consultation', quantity: 1, unitPrice: 1500 }, { description: 'Fasting Blood Sugar', quantity: 1, unitPrice: 1000 }] },
    },
  });
  await prisma.payment.create({
    data: { hospitalId, invoiceId: paid.id, amount: 2500, method: PaymentMethod.CASH, receivedById: users.reception },
  });
  await prisma.invoice.create({
    data: {
      hospitalId,
      patientId: patients[0],
      number: 'INV-0002',
      status: InvoiceStatus.PENDING,
      total: 1500,
      createdById: users.reception,
      items: { create: [{ description: 'Consultation', quantity: 1, unitPrice: 1500 }] },
    },
  });

  console.log('Sample clinical data created.');
  printSummary();
}

function printSummary() {
  console.log('\nSeed complete. Demo hospital:', HOSPITAL_CODE);
  console.log('Password for every demo user:', DEV_PASSWORD);
  console.log('Logins:');
  for (const e of [
    'admin@demo-hospital.test (HOSPITAL_ADMIN)',
    'dr.malik@demo-hospital.test (DOCTOR)',
    'dr.siddiqui@demo-hospital.test (DOCTOR)',
    'nurse@demo-hospital.test (NURSE)',
    'lab@demo-hospital.test (LAB_TECH)',
    'pharmacy@demo-hospital.test (PHARMACIST)',
    'reception@demo-hospital.test (RECEPTIONIST)',
  ]) {
    console.log('  -', e);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
