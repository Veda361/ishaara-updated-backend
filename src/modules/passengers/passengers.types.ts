export interface PassengerProfileView {
  id: string;
  userId: string;
  profilePhotoObjectKey: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  preferences: Record<string, unknown> | null;
  isProfileCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}
